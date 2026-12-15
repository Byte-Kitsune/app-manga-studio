export const settings = {
  title: 'Settings',
  storageHint: 'Language and reading direction are stored in this browser; models and API keys are stored on the server (never in backups).',
  interfaceLanguage: 'Interface language',
  languageAuto: 'Automatic (browser)',
  falKey: 'fal.ai API key',

  storyAi: {
    title: 'Story AI',
    hint: 'Text (chapter drafts, impact check, fleshing out characters/world). Images always go through fal.ai.',
    backends: {
      'claude-cli': { label: 'Claude CLI', sub: 'your own Claude subscription, logged in locally' },
      anthropic: { label: 'Claude API', sub: 'Anthropic API key, billed per token' },
      fal: { label: 'fal / OpenRouter', sub: 'same fal.ai key as for images' },
    },
    openRouterModel: 'OpenRouter model via fal',
    openRouterModelHint: 'e.g. anthropic/claude-sonnet-5.5 or a cheaper Gemini/GPT model',
    anthropicKey: 'Anthropic API key',
    anthropicKeyHint: 'or set ANTHROPIC_API_KEY for the server',
    model: 'Model',
    anthropicModelHint: 'Anthropic model ID',
    cliModelHint: 'alias (opus, sonnet, fable) or full ID',
    effort: 'Effort',
    effortHint: 'thinking depth',
    efforts: {
      low: 'low – fast, cheap',
      medium: 'medium – default',
      high: 'high – more thorough',
      xhigh: 'xhigh',
      max: 'max – expensive, slow',
    },
    timeout: 'Timeout (s)',
    cliHint:
      'Uses the Claude CLI logged in on this machine (or in the container), i.e. your own subscription. For personal use only – do not run the app as a service for others. Costs shown are the list price reported by the CLI.',
  },

  status: {
    checking: 'Checking backend…',
    unreachable: 'No backend reachable. The Claude backends need "npm run dev" or Docker (not the static build).',
    cliFound: 'Claude CLI found ({version}). Log in via "claude" or CLAUDE_CODE_OAUTH_TOKEN.',
    cliMissing: 'Claude CLI not available: {error}',
    unknown: 'unknown',
    apiReady: 'Backend reachable, an Anthropic API key is set.',
    apiNeedsKey: 'Backend reachable, but no Anthropic API key is set yet – enter one below.',
    recheck: 'Check again',
  },

  images: {
    title: 'Image models',
    textToImage: 'Image without references',
    edit: 'Image with references (edit)',
    endpointHint:
      'The image endpoints must understand the parameters {params} (Nano Banana family, many edit models).',
    resolution: 'Resolution',
    res05: '0.5K (drafts, 0.75×)',
    res1: '1K (default)',
    res2: '2K (final, 1.5×)',
    pricePerImage: 'Price per image at 1K (USD)',
    pricePerImageHint: 'for the cost estimate',
    readingDirection: 'Reading direction',
    rtl: 'Right → left (manga)',
    ltr: 'Left → right',
    safety: 'Safety tolerance',
    safetyHint: '1 = strict, 6 = permissive',
    resetModels: 'Reset models to defaults',
  },

  costs: {
    title: 'Costs (estimated)',
    summary: 'Total: {total} · images {images} · text {text}',
    recent: 'Recent items',
  },

  secrets: {
    save: 'Save',
    remove: 'Remove',
    saveJob: 'Save API key',
    saved: 'Key saved on the server.',
    removed: 'Key removed.',
    stored: 'stored on the server ({hint}) – enter a new key to replace it',
    fromEnv: 'Set via environment variable on the server ({hint}).',
  },

  mcp: {
    title: 'Claude Code (MCP)',
    hint: 'Let Claude Code read and edit this project and generate images. Run this once in a terminal; the app updates live while Claude works.',
    copy: 'Copy',
    copied: 'Command copied.',
  },

  project: {
    title: 'Project',
    hint: 'Everything is saved automatically on the server (data folder / Docker volume). Backups contain the project and all images.',
    exportJob: 'Export backup',
    download: 'Download backup (.zip)',
    load: 'Load backup',
    loadJob: 'Load backup',
    confirmReplace: 'Replace the current project with the backup?',
    loaded: 'Backup loaded.',
    newProject: 'New project',
    confirmNew: 'Really start a new, empty project? Make a backup first!',
  },
};
