// Capture contract for Wave A and the B1 main views. No browser side effects on import.
import mainCases from '../apps/key/src/renderer/action-specimen-cases.json' with { type: 'json' };
import shellCases from '../apps/key/src/renderer/shell-specimen-cases.json' with { type: 'json' };
/** The main views, then whole shell windows (shell-specimen.tsx). */
export const mainSurfaces = [...Object.keys(mainCases), ...Object.keys(shellCases)];
export const waveASurfaces = [
  'web-reader', 'image-viewer', 'video-player', 'media-annotations',
  'file-typescript', 'file-tab', 'file-python', 'file-r', 'file-julia', 'file-markdown', 'file-yaml', 'file-search', 'file-conflict', 'large-file',
  'csv-table', 'terminal', 'run-chooser', 'run-exit',
  'citation-reference', 'citation-reference-mobile', 'citation-fallback', 'citation-explainer', 'citation-offer', 'citation-offer-mobile',
  'extension-popup', 'extension-options', 'trigger-hover', 'notice-fallback', 'overleaf-inserted', 'docs-trigger', 'docs-pasted',
  'keyboard-settings', 'keyboard-conflicts', 'keyboard-navigation', 'command-hints', 'command-palette',
];
/** K10 theme specimens (theme-specimen.cjs): Key, Paper and High contrast over the shell and
 *  Settings › Appearance, and Paper's shell at the other two densities. */
export const themeSurfaces = [
  ...['key', 'paper', 'high-contrast'].flatMap(theme => ['shell', 'settings'].map(view => `k10-theme-${theme}-${view}`)),
  'k10-theme-paper-shell-compact', 'k10-theme-paper-shell-comfortable',
];
export const surfaces = [...waveASurfaces, ...mainSurfaces, ...themeSurfaces];
export const themes = ['light', 'dark'];
export const expectedShots = directory => surfaces.flatMap(surface => themes.map(theme => ({ surface, theme, path: `${directory}/${surface}-${theme}.png` })));
