export const lib = {
  fal: {
    noKey: 'No fal.ai API key set – please add one in Settings.',
    referenceNotFound: 'Reference image not found.',
    queued: 'queued…',
    generating: 'generating…',
    noImage: 'The model returned no image (possibly blocked by the safety filter).',
    uploaded: '(uploaded)',
  },
  json: {
    noJson: 'The AI did not return any JSON.',
    incomplete: 'The AI reply was incomplete (JSON cut off). Try requesting fewer pages.',
  },
  backup: {
    noProjectJson: 'No project.json found in the backup.',
  },
  render: {
    noDescription: '(no description)',
    exportFailed: 'Export failed',
  },
  panelGen: {
    panelNotFound: 'Panel not found.',
    fillPanel: 'This panel is a solid fill and needs no image.',
    characterNotFound: 'Character not found.',
    worldNotFound: 'World entry not found.',
    variantNotFound: 'Variant not found.',
    noDescription: 'This panel has no image description yet.',
    noSelectedImage: 'No selected image to refine.',
    panelNote: 'Page {page}, panel {panel}',
    sketchNote: 'Sketch – page {page}, panel {panel}',
    refinedNote: 'Refined: {instruction}',
    rewriteCost: 'Image text rewritten',
    rewriteFailed: 'The story AI could not rewrite your text, so the image was made from your original wording: {error}',
    notRewritten: 'original wording (story AI not available)',
  },
};
