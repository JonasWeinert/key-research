import { surfaces, themes } from './specimen-surfaces.mjs';
export { mainSurfaces } from './specimen-surfaces.mjs';

export const databaseStates = ['', 'details', 'focus', 'hover', 'tasks', 'gallery', 'board', 'calendar', 'calendar-tray', 'timeline'];
export const baselineSurfaces = [...surfaces, ...databaseStates.map(state => `database${state ? '-' + state : ''}`)];
export const baselineShots = directory => baselineSurfaces.flatMap(surface => themes.map(theme => ({ surface, theme, path: `${directory}/${surface}-${theme}.png` })));
export const databaseOriginal = (state, theme) => `/tmp/database-specimen-${theme}${state ? '-' + state : ''}.png`;
