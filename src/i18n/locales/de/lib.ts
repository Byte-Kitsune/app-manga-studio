import type { Messages } from '../..';

export const lib: Messages['lib'] = {
  fal: {
    noKey: 'Kein fal.ai API-Key hinterlegt – bitte in den Einstellungen eintragen.',
    referenceNotFound: 'Referenzbild nicht gefunden.',
    queued: 'in Warteschlange…',
    generating: 'generiere…',
    noImage: 'Das Modell hat kein Bild zurückgegeben (evtl. Safety-Filter).',
    uploaded: '(hochgeladen)',
  },
  json: {
    noJson: 'Keine JSON-Antwort von der KI erhalten.',
    incomplete: 'Die KI-Antwort war unvollständig (JSON abgeschnitten). Evtl. weniger Seiten anfordern.',
  },
  backup: {
    noProjectJson: 'Keine project.json im Backup gefunden.',
  },
  render: {
    noDescription: '(keine Beschreibung)',
    exportFailed: 'Export fehlgeschlagen',
  },
  panelGen: {
    panelNotFound: 'Panel nicht gefunden.',
    fillPanel: 'Dieses Panel ist eine Farbfläche und braucht kein Bild.',
    characterNotFound: 'Figur nicht gefunden.',
    worldNotFound: 'Welteintrag nicht gefunden.',
    variantNotFound: 'Variante nicht gefunden.',
    noDescription: 'Das Panel hat noch keine Bildbeschreibung.',
    noSelectedImage: 'Kein ausgewähltes Bild zum Nachbessern.',
    panelNote: 'Seite {page}, Panel {panel}',
    sketchNote: 'Skizze – Seite {page}, Panel {panel}',
    refinedNote: 'Nachgebessert: {instruction}',
    rewriteCost: 'Bildtext umgeschrieben',
    rewriteFailed: 'Die Story-KI konnte deinen Text nicht umschreiben, das Bild entstand aus deinem Originaltext: {error}',
    notRewritten: 'Originaltext (Story-KI nicht erreichbar)',
  },
};
