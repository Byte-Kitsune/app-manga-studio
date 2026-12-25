import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { produce } from 'immer';
import type { CostEntry, GenerationSettings, Project, SecretName, SecretStatus, Settings, UiSettings } from './types';
import { DEFAULT_GENERATION_SETTINGS, DEFAULT_UI_SETTINGS, emptyProject, uid } from './types';
import {
  CLIENT_ID,
  ConflictError,
  fetchProject,
  fetchSettings,
  generateOnServer,
  saveProject,
  subscribeProjectEvents,
  updateServerSettings,
} from './lib/api';
import type { GenerateRequest, GenerateResponse } from './lib/llmTypes';
import { merge3, reuseUnchanged } from './lib/merge';
import { getLocale, resolveLocale, setLocale, t } from './i18n';

interface Job {
  id: string;
  label: string;
  status?: string;
}
interface Toast {
  id: string;
  msg: string;
  kind: 'info' | 'error';
}

interface StoreValue {
  project: Project;
  /** Always the latest state – for long-running async flows. */
  getProject: () => Project;
  update: (fn: (draft: Project) => void) => void;
  replaceProject: (p: Project) => void;
  /** Discards local state and loads the project from the server (e.g. after a backup import). */
  reloadFromServer: () => Promise<void>;
  undo: () => void;
  canUndo: boolean;
  settings: Settings;
  setSettings: (s: Settings) => void;
  secrets: Record<SecretName, SecretStatus>;
  saveSecret: (name: SecretName, value: string) => Promise<void>;
  jobs: Job[];
  toasts: Toast[];
  toast: (msg: string, kind?: 'info' | 'error') => void;
  /** Runs an async action, shows it as a job and catches errors. */
  run: <T>(label: string, fn: (setStatus: (s: string) => void) => Promise<T>) => Promise<T | undefined>;
  /** `via` = backend (e.g. "Claude CLI"), appended to the label. */
  addCost: (kind: CostEntry['kind'], usd: number, label: string, via?: string) => void;
  /** Generates images on the server (which attaches them to the project) and syncs the result. */
  generate: (req: GenerateRequest) => Promise<GenerateResponse>;
  /** Saves pending local changes now. */
  flush: () => Promise<void>;
}

const Ctx = createContext<StoreValue | null>(null);

const UI_SETTINGS_KEY = 'manga-studio-settings';
const SAVE_DELAY = 400;

function loadUiSettings(): UiSettings {
  try {
    const raw = localStorage.getItem(UI_SETTINGS_KEY);
    if (raw) {
      const s = JSON.parse(raw) as Partial<UiSettings>;
      return { uiLanguage: s.uiLanguage ?? DEFAULT_UI_SETTINGS.uiLanguage, readingDirection: s.readingDirection ?? DEFAULT_UI_SETTINGS.readingDirection };
    }
  } catch {
    /* ignore */
  }
  return DEFAULT_UI_SETTINGS;
}

const NO_SECRETS: Record<SecretName, SecretStatus> = {
  falKey: { set: false, source: null },
  anthropicApiKey: { set: false, source: null },
};

export function StoreProvider({ children }: { children: ReactNode }) {
  const [project, setProjectState] = useState<Project | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [uiSettings, setUiSettings] = useState<UiSettings>(loadUiSettings);
  const [genSettings, setGenSettings] = useState<GenerationSettings>(DEFAULT_GENERATION_SETTINGS);
  const [secrets, setSecrets] = useState(NO_SECRETS);
  // Applied during render so all children render in the chosen language right away.
  setLocale(resolveLocale(uiSettings.uiLanguage));
  const [jobs, setJobs] = useState<Job[]>([]);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const history = useRef<Project[]>([]);
  const lastPush = useRef(0);
  const [canUndo, setCanUndo] = useState(false);

  const projectRef = useRef<Project | null>(null);
  /** Last state known to be stored on the server – the base for three-way merges. */
  const baseRef = useRef<{ revision: number; project: Project | null }>({ revision: 0, project: null });
  const syncQueue = useRef<Promise<unknown>>(Promise.resolve());
  const saveTimer = useRef<ReturnType<typeof setTimeout>>();

  const setProject = useCallback((p: Project) => {
    projectRef.current = p;
    setProjectState(p);
  }, []);
  const getProject = useCallback(() => projectRef.current!, []);

  const toast = useCallback((msg: string, kind: 'info' | 'error' = 'info') => {
    const id = uid();
    setToasts((t) => [...t, { id, msg, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 9000 : 4000);
  }, []);

  // ------------------------------------------------------------ sync engine

  /** All server sync operations run one after another. */
  const enqueue = useCallback(<T,>(op: () => Promise<T>): Promise<T> => {
    const p = syncQueue.current.then(op);
    syncQueue.current = p.catch(() => undefined);
    return p;
  }, []);

  /** Fetches the server state and merges it with local unsaved edits. */
  const pull = useCallback(
    async (foreign: boolean) => {
      const env = await fetchProject();
      const base = baseRef.current;
      if (!env.project || env.revision <= base.revision) return;
      const local = projectRef.current;
      const remote = reuseUnchanged(base.project, env.project);
      const merged = !local || local === base.project || !base.project ? remote : merge3(base.project, local, remote);
      baseRef.current = { revision: env.revision, project: remote };
      if (foreign) {
        // Undo snapshots predate the remote change; replaying them would revert it.
        history.current = [];
        setCanUndo(false);
      }
      setProject(merged);
    },
    [setProject],
  );

  const saveLoop = useCallback(async () => {
    for (let attempt = 0; attempt < 5; attempt++) {
      const local = projectRef.current;
      const base = baseRef.current;
      if (!local || local === base.project) return;
      try {
        const r = await saveProject(local, base.revision);
        baseRef.current = { revision: r.revision, project: local };
      } catch (e) {
        if (e instanceof ConflictError) {
          await pull(true);
          continue;
        }
        throw e;
      }
      if (projectRef.current === local) return;
    }
  }, [pull]);

  const saveNow = useCallback(
    () =>
      enqueue(saveLoop).catch((e) => {
        console.error(e);
        toast(t('common.sync.saveFailed', { error: e instanceof Error ? e.message : String(e) }), 'error');
      }),
    [enqueue, saveLoop, toast],
  );

  const flush = useCallback(async () => {
    clearTimeout(saveTimer.current);
    await saveNow();
  }, [saveNow]);

  const reloadFromServer = useCallback(
    () =>
      enqueue(async () => {
        const env = await fetchProject();
        const p = env.project ?? emptyProject();
        baseRef.current = { revision: env.revision, project: env.project };
        history.current = [];
        setCanUndo(false);
        setProject(p);
      }),
    [enqueue, setProject],
  );

  // Initial load
  useEffect(() => {
    Promise.all([reloadFromServer(), fetchSettings()])
      .then(([, s]) => {
        setGenSettings(s.settings);
        setSecrets(s.secrets);
      })
      .catch((e) => setLoadError(e instanceof Error ? e.message : String(e)));
  }, [reloadFromServer]);

  // Live updates from MCP, image generation and other tabs
  useEffect(
    () =>
      subscribeProjectEvents(
        (e) => {
          if (e.source !== CLIENT_ID && e.revision > baseRef.current.revision) void enqueue(() => pull(true)).catch(console.error);
        },
        () => void enqueue(() => pull(true)).catch(console.error),
      ),
    [enqueue, pull],
  );

  // Autosave (debounced)
  useEffect(() => {
    if (!project || project === baseRef.current.project) return;
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => void saveNow(), SAVE_DELAY);
    return () => clearTimeout(saveTimer.current);
  }, [project, saveNow]);

  // Save when the tab is hidden/closed
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') void flush();
    };
    document.addEventListener('visibilitychange', onHide);
    return () => document.removeEventListener('visibilitychange', onHide);
  }, [flush]);

  // ------------------------------------------------------------ editing

  const update = useCallback(
    (fn: (draft: Project) => void) => {
      const prev = projectRef.current;
      if (!prev) return;
      const now = Date.now();
      if (now - lastPush.current > 1200) {
        history.current.push(prev);
        if (history.current.length > 60) history.current.shift();
        lastPush.current = now;
        setCanUndo(true);
      }
      setProject(produce(prev, fn));
    },
    [setProject],
  );

  const undo = useCallback(() => {
    const prev = history.current.pop();
    if (prev) setProject(prev);
    lastPush.current = 0;
    setCanUndo(history.current.length > 0);
  }, [setProject]);

  const replaceProject = useCallback(
    (p: Project) => {
      history.current = [];
      setCanUndo(false);
      setProject(p);
    },
    [setProject],
  );

  const generate = useCallback(
    async (req: GenerateRequest) => {
      await flush();
      const r = await generateOnServer({ ...req, locale: getLocale() });
      await enqueue(() => pull(false));
      if (r.warning) toast(r.warning, 'error');
      return r;
    },
    [flush, enqueue, pull, toast],
  );

  // ------------------------------------------------------------ settings

  const settingsTimer = useRef<ReturnType<typeof setTimeout>>();
  const setSettings = useCallback(
    (s: Settings) => {
      const ui: UiSettings = { uiLanguage: s.uiLanguage, readingDirection: s.readingDirection };
      setUiSettings(ui);
      localStorage.setItem(UI_SETTINGS_KEY, JSON.stringify(ui));
      const gen = Object.fromEntries(Object.keys(DEFAULT_GENERATION_SETTINGS).map((k) => [k, s[k as keyof Settings]])) as unknown as GenerationSettings;
      setGenSettings(gen);
      clearTimeout(settingsTimer.current);
      settingsTimer.current = setTimeout(() => {
        updateServerSettings({ settings: gen }).catch((e) => toast(t('common.sync.settingsFailed', { error: String(e) }), 'error'));
      }, 500);
    },
    [toast],
  );

  const saveSecret = useCallback(async (name: SecretName, value: string) => {
    const r = await updateServerSettings({ secrets: { [name]: value } });
    setSecrets(r.secrets);
  }, []);

  // ------------------------------------------------------------ jobs & costs

  const run = useCallback(
    async <T,>(label: string, fn: (setStatus: (s: string) => void) => Promise<T>) => {
      const id = uid();
      setJobs((j) => [...j, { id, label }]);
      const setStatus = (s: string) => setJobs((j) => j.map((x) => (x.id === id ? { ...x, status: s } : x)));
      try {
        return await fn(setStatus);
      } catch (e) {
        console.error(e);
        const msg = e instanceof Error ? e.message : String(e);
        toast(`${label}: ${msg}`, 'error');
        return undefined;
      } finally {
        setJobs((j) => j.filter((x) => x.id !== id));
      }
    },
    [toast],
  );

  const addCost = useCallback(
    (kind: CostEntry['kind'], usd: number, label: string, via?: string) => {
      if (!usd) return;
      update((d) => {
        d.costs.push({ at: Date.now(), kind, usd, label: via ? `${label} · ${via}` : label });
        if (d.costs.length > 2000) d.costs.splice(0, d.costs.length - 2000);
      });
    },
    [update],
  );

  if (loadError) return <div className="loading">{t('common.sync.loadFailed', { error: loadError })}</div>;
  if (!project) return <div className="loading">{t('common.loadingProject')}</div>;

  return (
    <Ctx.Provider
      value={{
        project,
        getProject,
        update,
        replaceProject,
        reloadFromServer,
        undo,
        canUndo,
        settings: { ...uiSettings, ...genSettings },
        setSettings,
        secrets,
        saveSecret,
        jobs,
        toasts,
        toast,
        run,
        addCost,
        generate,
        flush,
      }}
    >
      {children}
    </Ctx.Provider>
  );
}

export function useStore(): StoreValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('StoreProvider missing');
  return v;
}
