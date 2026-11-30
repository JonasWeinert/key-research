import React from 'react';
import { createRoot } from 'react-dom/client';
import { Editor, EditorState, ContentState, SelectionState, RichUtils } from 'draft-js';
let state = EditorState.createWithContent(ContentState.createFromText('Before replace after')), set;
function App() {
  const [value, setValue] = React.useState(state); set = setValue; state = value;
  return <Editor editorState={value} onChange={v => { state = v; setValue(v); }} handleKeyCommand={(c, s) => { const n = RichUtils.handleKeyCommand(s, c); if (n) { state = n; setValue(n); return 'handled'; } return 'not-handled'; }} />;
}
createRoot(document.querySelector('#editor')).render(<App />);
globalThis.fixture = { text: () => state.getCurrentContent().getPlainText(), html: () => document.querySelector('#editor').innerHTML,
  select: (from, to) => { const key = state.getCurrentContent().getFirstBlock().getKey(); const next = EditorState.forceSelection(state, SelectionState.createEmpty(key).merge({ anchorOffset: from, focusOffset: to, hasFocus: true })); state = next; set(next); } };
