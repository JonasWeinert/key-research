import {test,expect} from 'vitest';
import {Schema} from '@tiptap/pm/model';
import {publicCitationSource,parseCiteHref} from '../../../apps/key-office/apps/key/src/renderer/citation-model/model';
import {itemFromHref} from '../ui/note-editor/types';
import {noteCitations} from '../ui/note-editor/citations';
const href = 'https://custom.example/r/doi%3A10.1000%2Fx?k=s1&w=ws&m=e30&cite='+encodeURIComponent(JSON.stringify([{id:'s1',locator:'12'},{id:'s2',prefix:'see'}]));
test('public hyperlinks remain note citation objects with groups and locators',()=> {
  expect(publicCitationSource(href)).toBe('s1'); expect(parseCiteHref(href)).toEqual([{id:'s1',locator:'12'},{id:'s2',prefix:'see'}]);
  expect(itemFromHref(href)).toEqual({kind:'source',id:'s1',anchor:'page:11'});
  const schema = new Schema({nodes:{doc:{content:'paragraph+'},paragraph:{content:'text*'},text:{}},marks:{link:{attrs:{href:{}}}}});
  const doc = schema.node('doc',null,[schema.node('paragraph',null,[schema.text('(Smith, 2026)',[schema.marks.link.create({href})])])]);
  expect(noteCitations(doc)).toMatchObject([{id:'s1',explicit:true,items:[{id:'s1',locator:'12'},{id:'s2',prefix:'see'}]}]);
  expect(itemFromHref('https://example.org/?cite=[]')).toBeNull(); expect(publicCitationSource(href+'&k=other')).toBeNull();
  expect(publicCitationSource(href.replace('https:','http:'))).toBeNull();
  expect(itemFromHref(href+'#%FF')).toBeNull();
  expect(publicCitationSource(href.replace('s1','different'))).toBeNull();
  expect(publicCitationSource('https://cite.example/r/-?k=a&w=b&m=e30&cite=broken')).toBeNull();
});
