// Capture contract for Wave A and the B1 main views. No browser side effects on import.
import mainCases from '../apps/key/src/renderer/action-specimen-cases.json' with { type: 'json' };
export const mainSurfaces = Object.keys(mainCases);
export const waveASurfaces = [
  'web-reader', 'image-viewer', 'video-player',
  'file-typescript', 'file-python', 'file-r', 'file-julia', 'file-markdown', 'file-yaml', 'file-search', 'file-conflict', 'large-file',
  'csv-table', 'terminal', 'run-chooser', 'run-exit',
  'citation-reference', 'citation-reference-mobile', 'citation-fallback', 'citation-explainer', 'citation-offer', 'citation-offer-mobile',
  'extension-popup', 'extension-options', 'picker-contenteditable', 'picker-textarea', 'overleaf-picker', 'overleaf-restored',
  'docs-picker-citation', 'docs-picker-bibliography', 'docs-pasted-citation', 'docs-pasted-bibliography',
  'keyboard-settings', 'keyboard-conflicts', 'keyboard-navigation', 'command-hints', 'command-palette',
];
export const surfaces = [...waveASurfaces, ...mainSurfaces];
export const themes = ['light', 'dark'];
export const expectedShots = directory => surfaces.flatMap(surface => themes.map(theme => ({ surface, theme, path: `${directory}/${surface}-${theme}.png` })));
