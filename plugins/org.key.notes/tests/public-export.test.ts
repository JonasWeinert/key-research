// @vitest-environment jsdom
import {test,expect} from 'vitest';
import {Editor} from '@tiptap/core';
import {buildSchemaExtensions,serializeNote} from '../ui/note-editor/schema';
import {NoteRuntimeExtension,type NoteRuntime} from '../ui/note-editor/runtime';
import {citeHref,noteCitations,refreshCitations,placeCitation} from '../ui/note-editor/citations';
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

test('new citations carry the host hyperlink immediately and cancel stale insertions',async()=> {
  const href='https://cite.example/r/-?k=s1&w=ws&m=e30&cite='+encodeURIComponent(JSON.stringify([{id:'s1'}]));
  let finish!:(value:{citations:string[];hrefs:string[]})=>void;
  let delayed=false;
  const runtime={citationStyle:()=>({}),renderNote:async()=>delayed ? new Promise<{citations:string[];hrefs:string[]}>(r=>finish=r) : {citations:['[1]'],hrefs:[href]}} as unknown as NoteRuntime;
  const editor=new Editor({extensions:[...buildSchemaExtensions(),NoteRuntimeExtension.configure({runtime})],content:''});
  try {
    expect(await placeCitation(editor,{from:1,to:1},[{id:'s1'}])).toBe(true);
    expect(noteCitations(editor.state.doc)[0].href).toBe(href);expect(serializeNote(editor)).toContain(href);
    delayed=true;const pending=placeCitation(editor,{from:1,to:1},[{id:'s1'}]);
    editor.commands.insertContent('Changed');finish({citations:['[1]'],hrefs:[href]});
    expect(await pending).toBe(false);expect(noteCitations(editor.state.doc)).toHaveLength(1);
  }finally{editor.destroy();}
});
