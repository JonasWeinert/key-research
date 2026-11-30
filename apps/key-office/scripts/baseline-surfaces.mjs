import { surfaces, themes } from './specimen-surfaces.mjs';

export const databaseStates = ['', 'details', 'focus', 'hover', 'tasks', 'gallery', 'board', 'calendar', 'calendar-tray', 'timeline'];
// Required before any existing UI refactor. Item 3 supplies the missing builders.
export const mainSurfaces = ['library-list', 'source-inspector', 'pdf-toolbar', 'notes-editor', 'canvas', 'app-settings', 'app-sheet', 'app-menu'];
export const baselineSurfaces = [...surfaces, ...databaseStates.map(state => `database${state ? '-' + state : ''}`), ...mainSurfaces];
export const baselineShots = directory => baselineSurfaces.flatMap(surface => themes.map(theme => ({ surface, theme, path: `${directory}/${surface}-${theme}.png` })));
export const databaseOriginal = (state, theme) => `/tmp/database-specimen-${theme}${state ? '-' + state : ''}.png`;
