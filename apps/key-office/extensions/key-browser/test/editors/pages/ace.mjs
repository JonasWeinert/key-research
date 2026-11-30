import 'ace-builds/src-noconflict/ace.js';
const editor = globalThis.ace.edit(document.querySelector('#editor'), { value: 'Before replace after' });
editor.session.getUndoManager().reset();
globalThis.fixture = { text: () => editor.getValue(), select: (from, to) => { const d = editor.session.doc, R = globalThis.ace.require('ace/range').Range; editor.selection.setRange(R.fromPoints(d.indexToPosition(from), d.indexToPosition(to))); editor.focus(); } };
