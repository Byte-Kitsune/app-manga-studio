import { useEffect, useRef, useState } from 'react';
import { useStore } from '../store';
import type { SecretName, Settings } from '../types';
import { DEFAULT_SETTINGS, emptyProject } from '../types';
import { Field, TextInput } from '../ui';
import { downloadBackup, fetchBackendStatus, fetchComfyStatus, importBackupFile } from '../lib/api';
import type { BackendStatus, ComfyStatus, Effort, LlmBackend } from '../lib/llmTypes';
import { LOCALES, t, type LocaleSetting } from '../i18n';

const BACKENDS: LlmBackend[] = ['claude-cli', 'anthropic', 'fal'];
const EFFORTS: Effort[] = ['low', 'medium', 'high', 'xhigh', 'max'];

const usd = (n: number, digits = 2) => `$${n.toFixed(digits)}`;

/** Connection and model check of the local ComfyUI (settings are saved before the check runs). */
function ComfyStatusLine() {
  const [status, setStatus] = useState<ComfyStatus | null | undefined>(undefined);
  const load = () => {
    setStatus(undefined);
    fetchComfyStatus().then(setStatus);
  };
  useEffect(load, []);
  let kind: 'ok' | 'bad' | 'neutral' = 'neutral';
  let text = t('settings.status.checking');
  if (status === null) {
    kind = 'bad';
    text = t('settings.status.unreachable');
  } else if (status && !status.reachable) {
    kind = 'bad';
    text = t('settings.comfy.unreachable', { url: status.url });
  } else if (status && status.missing.length) {
    kind = 'bad';
    text = t('settings.comfy.missing', { files: status.missing.join(', ') });
  } else if (status) {
    kind = 'ok';
    text = t('settings.comfy.ready', { url: status.url, gpu: status.gpu ?? '?' });
  }
  return (
    <div className={`status-line ${kind}`}>
      <span className="status-dot" />
      <span className="status-text">{text}</span>
      <button className="tiny ghost" onClick={load}>
        {t('settings.status.recheck')}
      </button>
    </div>
  );
}

function EffortField({ value, onChange }: { value: Effort; onChange: (e: Effort) => void }) {
  return (
    <Field label={t('settings.storyAi.effort')} hint={t('settings.storyAi.effortHint')}>
      <select value={value} onChange={(e) => onChange(e.target.value as Effort)}>
        {EFFORTS.map((e) => (
          <option key={e} value={e}>
            {t(`settings.storyAi.efforts.${e}`)}
          </option>
        ))}
      </select>
    </Field>
  );
}

function SecretField({ name, label, hint, placeholder }: { name: SecretName; label: string; hint?: string; placeholder: string }) {
  const { secrets, saveSecret, run, toast } = useStore();
  const [value, setValue] = useState('');
  const st = secrets[name];
  const save = (v: string) =>
    run(t('settings.secrets.saveJob'), async () => {
      await saveSecret(name, v);
      setValue('');
      toast(v ? t('settings.secrets.saved') : t('settings.secrets.removed'));
    });
  return (
    <Field label={label} hint={hint}>
      {st.source === 'env' ? (
        <div className="secret-state">{t('settings.secrets.fromEnv', { hint: st.hint ?? '' })}</div>
      ) : (
        <div className="row tight">
              <input
                type="password"
                value={value}
                onChange={(e) => setValue(e.target.value)}
                placeholder={st.set ? t('settings.secrets.stored', { hint: st.hint ?? '' }) : placeholder}
                autoComplete="off"
              />
              <button className="secret-btn" disabled={!value.trim()} onClick={() => save(value)}>
                {t('settings.secrets.save')}
              </button>
              {st.set && (
                <button className="ghost danger secret-btn" onClick={() => save('')}>
                  {t('settings.secrets.remove')}
                </button>
              )}
            </div>
          )}
        </Field>
      );
    }

    function McpSection() {
      const { toast } = useStore();
      const command = `claude mcp add --transport http manga-studio ${window.location.origin}/mcp`;
      return (
        <>
          <h3>{t('settings.mcp.title')}</h3>
          <p className="hint">{t('settings.mcp.hint')}</p>
          <div className="command-line">
            <code>{command}</code>
            <button
              className="tiny ghost"
              onClick={() => navigator.clipboard.writeText(command).then(() => toast(t('settings.mcp.copied')), () => undefined)}
            >
              {t('settings.mcp.copy')}
            </button>
          </div>
    </>
  );
}

function BackendStatusLine({ backend }: { backend: Exclude<LlmBackend, 'fal'> }) {
  const { secrets } = useStore();
  const [status, setStatus] = useState<BackendStatus | null | undefined>(undefined);
  const load = () => {
    setStatus(undefined);
    fetchBackendStatus().then(setStatus);
  };
  useEffect(load, []);

  let kind: 'ok' | 'bad' | 'neutral' = 'neutral';
  let text = t('settings.status.checking');
  if (status === null) {
    kind = 'bad';
    text = t('settings.status.unreachable');
  } else if (status && backend === 'claude-cli') {
    const loggedOut = status.claudeCli.available && status.claudeCli.loggedIn === false;
    kind = status.claudeCli.available && !loggedOut ? 'ok' : 'bad';
    text = loggedOut
      ? t('settings.status.cliLoggedOut')
      : status.claudeCli.available
      ? t('settings.status.cliFound', { version: status.claudeCli.version ?? '?' })
      : t('settings.status.cliMissing', { error: status.claudeCli.error ?? t('settings.status.unknown') });
  } else if (status && backend === 'anthropic') {
    kind = 'ok';
    kind = secrets.anthropicApiKey.set ? 'ok' : 'bad';
    text = secrets.anthropicApiKey.set ? t('settings.status.apiReady') : t('settings.status.apiNeedsKey');
  }
  return (
    <div className={`status-line ${kind}`}>
      <span className="status-dot" />
      <span className="status-text">{text}</span>
      <button className="tiny ghost" onClick={load}>
        {t('settings.status.recheck')}
      </button>
    </div>
  );
}

/** Splits a message at `{params}` so it can host inline JSX (here: the list of <code> parameters). */
function withCodeParams(message: string, params: string[]) {
  const [before, after = ''] = message.split('{params}');
  return (
    <>
      {before}
      {params.map((p, i) => (
        <span key={p}>
          <code>{p}</code>
          {i < params.length - 1 ? ', ' : ''}
        </span>
      ))}
      {after}
    </>
  );
}

export function SettingsView() {
  const { project, settings, setSettings, replaceProject, reloadFromServer, flush, run, toast } = useStore();
  const fileRef = useRef<HTMLInputElement>(null);
  const set = (patch: Partial<Settings>) => setSettings({ ...settings, ...patch });
  const total = project.costs.reduce((n, c) => n + c.usd, 0);
  const imgTotal = project.costs.filter((c) => c.kind === 'image').reduce((n, c) => n + c.usd, 0);

  return (
    <div className="page-scroll narrow">
      <h2>{t('settings.title')}</h2>
      <p className="hint">{t('settings.storageHint')}</p>

      <div className="row">
        <Field label={t('settings.interfaceLanguage')}>
          <select value={settings.uiLanguage} onChange={(e) => set({ uiLanguage: e.target.value as LocaleSetting })}>
            <option value="auto">{t('settings.languageAuto')}</option>
            {Object.entries(LOCALES).map(([code, l]) => (
              <option key={code} value={code}>
                {l.label}
              </option>
            ))}
          </select>
        </Field>
        <SecretField name="falKey" label={t('settings.falKey')} placeholder="key_id:key_secret" />
      </div>

      <h3>{t('settings.storyAi.title')}</h3>
      <p className="hint">{t('settings.storyAi.hint')}</p>
      <div className="backend-choice">
        {BACKENDS.map((b) => (
          <label key={b} className={`backend-option ${settings.llmBackend === b ? 'on' : ''}`}>
            <input type="radio" name="llmBackend" checked={settings.llmBackend === b} onChange={() => set({ llmBackend: b })} />
            <span className="bo-title">{t(`settings.storyAi.backends.${b}.label`)}</span>
            <span className="bo-sub">{t(`settings.storyAi.backends.${b}.sub`)}</span>
          </label>
        ))}
      </div>

      {settings.llmBackend !== 'fal' && <BackendStatusLine backend={settings.llmBackend} />}

      {settings.llmBackend === 'fal' && (
        <Field label={t('settings.storyAi.openRouterModel')} hint={t('settings.storyAi.openRouterModelHint')}>
          <TextInput value={settings.llmModel} onChange={(v) => set({ llmModel: v })} />
        </Field>
      )}

      {settings.llmBackend === 'anthropic' && (
        <>
          <SecretField name="anthropicApiKey" label={t('settings.storyAi.anthropicKey')} hint={t('settings.storyAi.anthropicKeyHint')} placeholder="sk-ant-…" />
          <div className="row">
            <Field label={t('settings.storyAi.model')} hint={t('settings.storyAi.anthropicModelHint')}>
              <TextInput value={settings.anthropicModel} onChange={(v) => set({ anthropicModel: v })} placeholder="claude-opus-5-5" />
            </Field>
            <EffortField value={settings.llmEffort} onChange={(llmEffort) => set({ llmEffort })} />
          </div>
        </>
      )}

      {settings.llmBackend === 'claude-cli' && (
        <>
          <div className="row">
            <Field label={t('settings.storyAi.model')} hint={t('settings.storyAi.cliModelHint')}>
              <TextInput value={settings.claudeCliModel} onChange={(v) => set({ claudeCliModel: v })} placeholder="opus" />
            </Field>
            <EffortField value={settings.llmEffort} onChange={(llmEffort) => set({ llmEffort })} />
            <Field label={t('settings.storyAi.timeout')}>
              <input
                type="number"
                min={30}
                step={30}
                value={settings.llmTimeoutSec}
                onChange={(e) => set({ llmTimeoutSec: Math.max(30, Number(e.target.value) || 600) })}
              />
            </Field>
          </div>
          <p className="hint">{t('settings.storyAi.cliHint')}</p>
        </>
      )}

      <h3>{t('settings.images.title')}</h3>
      <div className="row">
        <Field label={t('settings.images.backend')}>
          <select value={settings.imageBackend} onChange={(e) => set({ imageBackend: e.target.value as Settings['imageBackend'] })}>
            <option value="fal">{t('settings.images.backends.fal')}</option>
            <option value="comfyui">{t('settings.images.backends.comfyui')}</option>
          </select>
        </Field>
      </div>
      <label className="check">
        <input type="checkbox" checked={settings.promptRewrite} onChange={(e) => set({ promptRewrite: e.target.checked })} />
        {t('settings.images.promptRewrite')}
      </label>
      <p className="hint">{t('settings.images.promptRewriteHint')}</p>
      {settings.imageBackend === 'comfyui' ? (
        <>
          <ComfyStatusLine />
          <div className="row">
            <Field label={t('settings.comfy.url')} hint={t('settings.comfy.urlHint')}>
              <TextInput value={settings.comfyUrl} onChange={(v) => set({ comfyUrl: v })} placeholder="http://127.0.0.1:8188" />
            </Field>
            <Field label={t('settings.comfy.steps')}>
              <input type="number" min={1} max={50} value={settings.comfySteps} onChange={(e) => set({ comfySteps: Number(e.target.value) })} />
            </Field>
          </div>
          <div className="row">
            <Field label={t('settings.comfy.unet')}>
              <TextInput value={settings.comfyUnet} onChange={(v) => set({ comfyUnet: v })} />
            </Field>
            <Field label={t('settings.comfy.clip')}>
              <TextInput value={settings.comfyClip} onChange={(v) => set({ comfyClip: v })} />
            </Field>
            <Field label={t('settings.comfy.vae')}>
              <TextInput value={settings.comfyVae} onChange={(v) => set({ comfyVae: v })} />
            </Field>
          </div>
          <p className="hint">{t('settings.comfy.hint')}</p>
        </>
      ) : (
        <>
          <div className="row">
            <Field label={t('settings.images.textToImage')}>
              <TextInput value={settings.textToImageModel} onChange={(v) => set({ textToImageModel: v })} />
            </Field>
            <Field label={t('settings.images.edit')}>
              <TextInput value={settings.editModel} onChange={(v) => set({ editModel: v })} />
            </Field>
          </div>
          <p className="hint">{withCodeParams(t('settings.images.endpointHint'), ['prompt', 'image_urls', 'aspect_ratio', 'num_images'])}</p>
          <div className="row">
            <Field label={t('settings.images.resolution')}>
              <select value={settings.resolution} onChange={(e) => set({ resolution: e.target.value as Settings['resolution'] })}>
                <option value="0.5K">{t('settings.images.res05')}</option>
                <option value="1K">{t('settings.images.res1')}</option>
                <option value="2K">{t('settings.images.res2')}</option>
              </select>
            </Field>
            <Field label={t('settings.images.pricePerImage')} hint={t('settings.images.pricePerImageHint')}>
              <input type="number" step="0.005" value={settings.costPerImage} onChange={(e) => set({ costPerImage: Number(e.target.value) })} />
            </Field>
          </div>
          <div className="row">
            <Field label={t('settings.images.sketchModel')}>
              <TextInput value={settings.sketchModel} onChange={(v) => set({ sketchModel: v })} />
            </Field>
            <Field label={t('settings.images.pricePerSketch')}>
              <input type="number" step="0.001" value={settings.costPerSketch} onChange={(e) => set({ costPerSketch: Number(e.target.value) })} />
            </Field>
          </div>
          <p className="hint">{withCodeParams(t('settings.images.sketchModelHint'), ['prompt', 'image_size', 'num_images'])}</p>
        </>
      )}
      <div className="row">
        <Field label={t('settings.images.readingDirection')}>
          <select value={settings.readingDirection} onChange={(e) => set({ readingDirection: e.target.value as Settings['readingDirection'] })}>
            <option value="rtl">{t('settings.images.rtl')}</option>
            <option value="ltr">{t('settings.images.ltr')}</option>
          </select>
        </Field>
        <Field label={t('settings.images.safety')} hint={t('settings.images.safetyHint')}>
          <select value={settings.safetyTolerance} onChange={(e) => set({ safetyTolerance: e.target.value as Settings['safetyTolerance'] })}>
            {['1', '2', '3', '4', '5', '6'].map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        </Field>
      </div>
      <button
        className="ghost"
        onClick={() =>
          setSettings({ ...DEFAULT_SETTINGS, uiLanguage: settings.uiLanguage, readingDirection: settings.readingDirection, llmBackend: settings.llmBackend })
        }
      >
        {t('settings.images.resetModels')}
      </button>

      <h3>{t('settings.costs.title')}</h3>
      <p>{t('settings.costs.summary', { total: usd(total), images: usd(imgTotal), text: usd(total - imgTotal) })}</p>
      <details>
        <summary>{t('settings.costs.recent')}</summary>
        <ul className="cost-list">
          {project.costs
            .slice(-40)
            .reverse()
            .map((c, i) => (
              <li key={i}>
                {new Date(c.at).toLocaleString()} – {c.label}: {usd(c.usd, 3)}
              </li>
            ))}
        </ul>
      </details>

      <McpSection />

      <h3>{t('settings.project.title')}</h3>
      <p className="hint">{t('settings.project.hint')}</p>
      <div className="toolbar">
        <button onClick={() => run(t('settings.project.exportJob'), async () => {
            await flush();
            downloadBackup();
          })}>{t('settings.project.download')}</button>
        <button className="ghost" onClick={() => fileRef.current?.click()}>
          {t('settings.project.load')}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".zip"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (!f || !confirm(t('settings.project.confirmReplace'))) return;
            run(t('settings.project.loadJob'), async () => {
              await importBackupFile(f);
              await reloadFromServer();
              toast(t('settings.project.loaded'));
            });
            e.target.value = '';
          }}
        />
        <button
          className="ghost danger"
          onClick={() => {
            if (confirm(t('settings.project.confirmNew'))) replaceProject(emptyProject());
          }}
        >
          {t('settings.project.newProject')}
        </button>
      </div>
    </div>
  );
}
