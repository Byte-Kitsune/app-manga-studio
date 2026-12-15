export const common = {
  appName: 'Manga Studio',
  brandTitle: 'Manga Studio – a Byte Kitsune project',
  loadingProject: 'Loading project…',
  tabs: {
    story: 'Story',
    characters: 'Characters ({count})',
    world: 'World ({count})',
    chapter: 'Chapter editor',
    settings: 'Settings',
  },
  undo: '↶ Undo',
  undoTitle: 'Undo (Ctrl+Z)',
  costTotalTitle: 'Estimated costs so far',
  sync: {
    loadFailed: 'Could not load the project from the backend: {error}',
    saveFailed: 'Saving failed: {error}',
    settingsFailed: 'Saving the settings failed: {error}',
  },
  backend: {
    unreachable: 'Backend not reachable. Is the app running via "npm run dev" or Docker?',
    missing: 'No backend found (static build?). The Claude backends need "npm run dev" or Docker.',
    httpError: 'HTTP {status}',
  },
};
