// Plain ProseMirror with no instance handle on the DOM: insertion must go through its paste handling.
import { Schema } from 'prosemirror-model';
import { EditorState, TextSelection } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { history, undo, redo } from 'prosemirror-history';
import { keymap } from 'prosemirror-keymap';
import { baseKeymap, toggleMark } from 'prosemirror-commands';
const schema = new Schema({ nodes: { doc: { content: 'block+' }, paragraph: { group: 'block', content: 'inline*', toDOM: () => ['p', 0], parseDOM: [{ tag: 'p' }] }, heading: { group: 'block', content: 'inline*', toDOM: () => ['h2', 0], parseDOM: [{ tag: 'h1' }, { tag: 'h2' }, { tag: 'h3' }] }, text: { group: 'inline' } },
  marks: { link: { attrs: { href: {} }, inclusive: false, toDOM: m => ['a', { href: m.attrs.href }, 0], parseDOM: [{ tag: 'a[href]', getAttrs: d => ({ href: d.getAttribute('href') }) }] }, strong: { toDOM: () => ['strong', 0], parseDOM: [{ tag: 'strong' }, { tag: 'b' }] } } });
const doc = schema.node('doc', null, [schema.node('paragraph', null, [schema.text('Before replace after')])]);
const view = new EditorView(document.querySelector('#editor'), { state: EditorState.create({ doc, plugins: [history(), keymap({ 'Mod-z': undo, 'Mod-Shift-z': redo, 'Mod-b': toggleMark(schema.marks.strong) }), keymap(baseKeymap)] }) });
globalThis.fixture = { text: () => view.state.doc.textContent, html: () => view.dom.innerHTML, select: (from, to) => view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, from + 1, to + 1))) };
