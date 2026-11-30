import React from 'react';
import { createRoot } from 'react-dom/client';
import { createEditor, Transforms, Node } from 'slate';
import { Slate, Editable, withReact, ReactEditor } from 'slate-react';
import { withHistory } from 'slate-history';
const editor = withHistory(withReact(createEditor()));
const initial = [{ type: 'paragraph', children: [{ text: 'Before replace after' }] }];
function App() { return <Slate editor={editor} initialValue={initial}><Editable id="slate" /></Slate>; }
createRoot(document.querySelector('#editor')).render(<App />);
globalThis.fixture = { text: () => Node.string(editor), html: () => document.querySelector('#editor').innerHTML, select: (from, to) => { ReactEditor.focus(editor); Transforms.select(editor, { anchor: { path: [0, 0], offset: from }, focus: { path: [0, 0], offset: to } }); } };
