import { EditorState } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { history, historyKeymap, defaultKeymap } from '@codemirror/commands';
const view = new EditorView({ state: EditorState.create({ doc: 'Before replace after', extensions: [history(), keymap.of([...defaultKeymap, ...historyKeymap])] }), parent: document.querySelector('#editor') });
globalThis.fixture = { text: () => view.state.doc.toString(), select: (from, to) => { view.dispatch({ selection: { anchor: from, head: to } }); view.focus(); } };
