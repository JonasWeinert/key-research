import Quill from 'quill';
const quill = new Quill('#editor', { modules: { history: { delay: 1000, userOnly: false } } });
quill.setText('Before replace after\n');
quill.history.clear();
globalThis.fixture = { text: () => quill.getText().replace(/\n$/, ''), html: () => quill.root.innerHTML, select: (from, to) => quill.setSelection(from, to - from) };
