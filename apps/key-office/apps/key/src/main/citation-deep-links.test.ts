import {test,expect} from 'vitest';
import {citationTarget,citationWorkspace} from './citation-deep-links';
test('citation links prefer their known workspace and otherwise use the current library',()=> {
  const href = 'key://cite/doi%3A10.1000%2Fx?k=source&w=other%20workspace&m=e30';
  expect(citationWorkspace(href)).toBe('other workspace');
  expect(citationTarget(href,['here','other workspace'],'here')).toBe('other workspace');
  expect(citationTarget(href,['here'],'here')).toBe('here');
  expect(citationTarget(href,['other workspace'])).toBe('other workspace');
  for (const bad of ['key://source/a','key://cite/-?k=a&w=b&w=c','key://user@cite/-?k=a&w=b','https://cite/-?k=a&w=b']) expect(citationWorkspace(bad)).toBeUndefined();
});
