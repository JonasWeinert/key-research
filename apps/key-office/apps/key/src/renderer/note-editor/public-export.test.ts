// @vitest-environment jsdom
import {test,expect} from 'vitest';
import {Editor} from '@tiptap/core';
import {buildSchemaExtensions,serializeNote} from './schema';
import {NoteRuntimeExtension,type NoteRuntime} from './runtime';
import {citeHref,noteCitations,refreshCitations} from './citations';
test('refresh upgrades unchanged citation text to public links in Markdown and HTML exports',async()=> {
  const href = 'https://cite.example/r/doi%3A10.1000%2Fx?k=s1&w=ws&m=e30&cite='+encodeURIComponent(JSON.stringify([{id:'s1',locator:'4'}]));
  const runtime = {citationStyle:()=>({}),renderNote:async()=>({citations:['(Smith, 2026)'],hrefs:[href]})} as unknown as NoteRuntime;
  const editor = new Editor({extensions:[...buildSchemaExtensions(),NoteRuntimeExtension.configure({runtime})],content:`Text [(Smith, 2026)](${citeHref([{id:'s1',locator:'4'}])}).`,contentType:'markdown'});
  try {
    await refreshCitations(editor);
    expect(noteCitations(editor.state.doc)[0].href).toBe(href);
    expect(serializeNote(editor)).toContain(`(${href})`); expect(editor.getHTML()).toContain('https://cite.example/r/doi%3A10.1000%2Fx');
    expect(noteCitations(editor.state.doc)[0].items).toEqual([{id:'s1',locator:'4'}]);
  } finally {editor.destroy();}
});
