import type { Messages } from '../..';

export const world: Messages['world'] = {
  title: 'Welt',
  add: '+ Eintrag',
  defaultName: 'Neuer Eintrag',
  allKinds: 'Alle Arten',
  emptyList: 'Orte, Fraktionen, Artefakte, Magiesysteme…',
  noneSelected: 'Kein Eintrag ausgewählt.',
  editor: {
    delete: 'Löschen',
    confirmDelete: '„{name}“ wirklich löschen?',
  },
  fields: {
    name: 'Name',
    kind: 'Art',
    description: 'Beschreibung',
    descriptionHint: 'Fakten, Geschichte, Regeln – geht an die Story-KI',
    visual: 'Aussehen',
    visualHint: 'geht in Bild-Prompts',
  },
  draft: {
    label: 'Mit KI ausarbeiten',
    button: 'Ausarbeiten lassen',
    job: '„{name}“ ausarbeiten',
    cost: 'Welt ausarbeiten: {name}',
  },
  image: {
    title: 'Referenzbild',
    empty: 'Ein Referenzbild hilft, Orte und Objekte über Panels hinweg gleich aussehen zu lassen.',
    noImage: 'Lore- und Regel-Einträge haben kein Bild – sie gehen als Wissen an die Story-KI.',
    generate: 'Generieren',
    upload: 'Hochladen',
    job: 'Referenzbild „{name}“',
    cost: 'Welt-Referenz: {name}',
    note: 'Referenz',
    enlarge: 'Groß',
    remove: 'Entfernen',
  },
};
