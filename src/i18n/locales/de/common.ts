import type { Messages } from '../..';

export const common: Messages['common'] = {
  appName: 'Manga Studio',
  brandTitle: 'Manga Studio – ein Byte-Kitsune-Projekt',
  loadingProject: 'Lade Projekt…',
  tabs: {
    story: 'Story',
    characters: 'Figuren ({count})',
    world: 'Welt ({count})',
    chapter: 'Kapitel-Editor',
    settings: 'Einstellungen',
  },
  undo: '↶ Rückgängig',
  undoTitle: 'Rückgängig (Strg+Z)',
  costTotalTitle: 'Geschätzte Kosten bisher',
  sync: {
    loadFailed: 'Projekt konnte nicht vom Backend geladen werden: {error}',
    saveFailed: 'Speichern fehlgeschlagen: {error}',
    settingsFailed: 'Einstellungen konnten nicht gespeichert werden: {error}',
  },
  backend: {
    unreachable: 'Backend nicht erreichbar. Läuft die App über „npm run dev“ oder Docker?',
    missing: 'Kein Backend gefunden (statischer Build?). Die Claude-Backends brauchen „npm run dev“ oder Docker.',
    httpError: 'HTTP {status}',
  },
};
