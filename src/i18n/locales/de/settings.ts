import type { Messages } from '../..';

export const settings: Messages['settings'] = {
  title: 'Einstellungen',
  storageHint: 'Sprache und Leserichtung liegen in diesem Browser; Modelle und API-Keys liegen auf dem Server (nie im Backup).',
  interfaceLanguage: 'Sprache der Oberfläche',
  languageAuto: 'Automatisch (Browser)',
  falKey: 'fal.ai API-Key',

  storyAi: {
    title: 'Story-KI',
    hint: 'Text (Kapitelentwürfe, Auswirkungs-Check, Figuren/Welt ausarbeiten). Bilder stellst du unten bei den Bild-Modellen ein.',
    backends: {
      'claude-cli': { label: 'Claude CLI', sub: 'eigenes Claude-Abo, lokal angemeldet' },
      anthropic: { label: 'Claude API', sub: 'Anthropic-API-Key, Abrechnung pro Token' },
      fal: { label: 'fal / OpenRouter', sub: 'gleicher fal.ai-Key wie für Bilder' },
    },
    openRouterModel: 'OpenRouter-Modell über fal',
    openRouterModelHint: 'z. B. anthropic/claude-sonnet-5.5 oder ein günstigeres Gemini-/GPT-Modell',
    anthropicKey: 'Anthropic API-Key',
    anthropicKeyHint: 'oder ANTHROPIC_API_KEY für den Server setzen',
    model: 'Modell',
    anthropicModelHint: 'Anthropic-Modell-ID',
    cliModelHint: 'Alias (opus, sonnet, fable) oder volle ID',
    effort: 'Effort',
    effortHint: 'Denktiefe',
    efforts: {
      low: 'low – schnell, günstig',
      medium: 'medium – Standard',
      high: 'high – gründlicher',
      xhigh: 'xhigh',
      max: 'max – teuer, langsam',
    },
    timeout: 'Timeout (s)',
    cliHint:
      'Nutzt die auf dem Rechner (bzw. im Container) angemeldete Claude CLI und damit dein eigenes Abo. Nur für den eigenen Gebrauch – die App nicht für andere betreiben. Die angezeigten Kosten sind der von der CLI gemeldete Listenpreis.',
  },

  status: {
    checking: 'Prüfe Backend…',
    unreachable: 'Kein Backend erreichbar. Die Claude-Backends brauchen „npm run dev“ oder Docker (nicht den statischen Build).',
    cliFound: 'Claude CLI gefunden ({version}). Anmeldung über „claude“ bzw. CLAUDE_CODE_OAUTH_TOKEN.',
    cliLoggedOut: 'Claude CLI gefunden, aber nicht angemeldet. „claude auth login“ ausführen (Docker: „docker compose exec app claude auth login“).',
    cliMissing: 'Claude CLI nicht verfügbar: {error}',
    unknown: 'unbekannt',
    apiReady: 'Backend erreichbar, ein Anthropic-API-Key ist gesetzt.',
    apiNeedsKey: 'Backend erreichbar, aber noch kein Anthropic-API-Key gesetzt – unten eintragen.',
    recheck: 'Neu prüfen',
  },

  images: {
    title: 'Bild-Modelle',
    promptRewrite: 'Meine Texte vor jedem Bild von der Story-KI umschreiben lassen',
    promptRewriteHint:
      'Schreib in deiner Sprache und sag einfach, was dich stört. Die Story-KI macht daraus eine genaue englische Bildbeschreibung; beim „Nachbessern“ sieht sie sich auch das aktuelle Bild an. Deine eigenen Texte bleiben unverändert. Dauert pro Auftrag ein paar Sekunden länger.',
    textToImage: 'Bild ohne Referenzen',
    edit: 'Bild mit Referenzen (Edit)',
    endpointHint: 'Die Bild-Endpunkte müssen die Parameter {params} verstehen (Nano-Banana-Familie, viele Edit-Modelle).',
    resolution: 'Auflösung',
    res05: '0.5K (Entwürfe, 0,75×)',
    res1: '1K (Standard)',
    res2: '2K (Final, 1,5×)',
    pricePerImage: 'Preis pro Bild bei 1K (USD)',
    pricePerImageHint: 'für die Kostenschätzung',
    sketchModel: 'Skizzen-Modell (Layout-Skizzen)',
    sketchModelHint: 'günstiger Text-zu-Bild-Endpunkt mit {params}',
    pricePerSketch: 'Preis pro Skizze (USD)',
    readingDirection: 'Leserichtung',
    rtl: 'Rechts → links (Manga)',
    ltr: 'Links → rechts',
    safety: 'Safety-Toleranz',
    safetyHint: '1 = streng, 6 = locker',
    resetModels: 'Modelle auf Standard zurücksetzen',
    backend: 'Bild-Backend',
    backends: {
      fal: 'fal.ai – Nano Banana (kostenpflichtig)',
      comfyui: 'ComfyUI lokal – FLUX 3 Klein (kostenlos)',
    },
  },

  comfy: {
    url: 'ComfyUI-Adresse',
    urlHint: 'leer = COMFY_URL oder http://127.0.0.1:8188',
    steps: 'Schritte',
    unet: 'Diffusionsmodell',
    clip: 'Text-Encoder',
    vae: 'VAE',
    hint: 'Bilder und Skizzen laufen auf deiner eigenen Grafikkarte und kosten nichts. FLUX 3 Klein bekommt einen kurzen Prompt mit dem Kurzstil aus der Story-Bibel. Im Docker-Betrieb die App mit compose.comfy.yaml starten, damit sie ComfyUI auf diesem Rechner erreicht.',
    ready: 'ComfyUI bereit unter {url} ({gpu}).',
    unreachable: 'ComfyUI unter {url} nicht erreichbar.',
    missing: 'In ComfyUI fehlen Modelldateien: {files}',
  },

  costs: {
    title: 'Kosten (geschätzt)',
    summary: 'Gesamt: {total} · davon Bilder {images} · Text {text}',
    recent: 'Letzte Posten',
  },

  secrets: {
    save: 'Speichern',
    remove: 'Entfernen',
    saveJob: 'API-Key speichern',
    saved: 'Key auf dem Server gespeichert.',
    removed: 'Key entfernt.',
    stored: 'auf dem Server gespeichert ({hint}) – neuen Key eingeben zum Ersetzen',
    fromEnv: 'Per Umgebungsvariable auf dem Server gesetzt ({hint}).',
  },

  mcp: {
    title: 'Claude Code (MCP)',
    hint: 'Claude Code kann dieses Projekt lesen, bearbeiten und Bilder generieren. Einmal im Terminal ausführen – die App aktualisiert sich live, während Claude arbeitet.',
    copy: 'Kopieren',
    copied: 'Befehl kopiert.',
  },

  project: {
    title: 'Projekt',
    hint: 'Alles wird automatisch auf dem Server gespeichert (data-Ordner bzw. Docker-Volume). Backups enthalten das Projekt und alle Bilder.',
    exportJob: 'Backup exportieren',
    download: 'Backup herunterladen (.zip)',
    load: 'Backup laden',
    loadJob: 'Backup laden',
    confirmReplace: 'Aktuelles Projekt durch das Backup ersetzen?',
    loaded: 'Backup geladen.',
    newProject: 'Neues Projekt',
    confirmNew: 'Wirklich ein neues, leeres Projekt beginnen? Vorher Backup machen!',
  },
};
