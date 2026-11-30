// Capture contract for every new Wave A surface. No browser side effects on import.
export const surfaces = [
  'web-reader', 'image-viewer', 'video-player',
  'file-typescript', 'file-python', 'file-r', 'file-julia', 'file-markdown', 'file-yaml', 'file-search', 'file-conflict', 'large-file',
  'csv-table', 'terminal', 'run-chooser', 'run-exit',
  'citation-reference', 'citation-reference-mobile', 'citation-fallback', 'citation-explainer', 'citation-offer', 'citation-offer-mobile',
  'extension-popup', 'extension-options', 'trigger-hover', 'notice-fallback', 'overleaf-inserted', 'docs-trigger', 'docs-pasted',
  'keyboard-settings', 'keyboard-conflicts', 'keyboard-navigation', 'command-hints', 'command-palette',
];
export const themes = ['light', 'dark'];
export const expectedShots = directory => surfaces.flatMap(surface => themes.map(theme => ({ surface, theme, path: `${directory}/${surface}-${theme}.png` })));
