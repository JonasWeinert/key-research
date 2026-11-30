import CodeMirror from 'codemirror';
const cm = CodeMirror(document.querySelector('#editor'), { value: 'Before replace after', lineNumbers: true });
globalThis.fixture = { text: () => cm.getValue(), select: (from, to) => { const d = cm.getDoc(); d.setSelection(d.posFromIndex(from), d.posFromIndex(to)); cm.focus(); } };
