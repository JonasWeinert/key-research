import * as monaco from 'monaco-editor/esm/vs/editor/editor.api.js';
self.MonacoEnvironment = { getWorker: () => new Worker(URL.createObjectURL(new Blob(['self.onmessage=()=>{}'], { type: 'text/javascript' }))) };
// Sites that load Monaco through its AMD loader expose this global, as here.
if (!new URLSearchParams(location.search).has('noglobal')) globalThis.monaco = monaco;
const editor = monaco.editor.create(document.querySelector('#editor'), { value: 'Before replace after', language: 'plaintext', automaticLayout: false, minimap: { enabled: false } });
globalThis.fixture = { text: () => editor.getModel().getValue(), select: (from, to) => { const m = editor.getModel(), s = m.getPositionAt(from), e = m.getPositionAt(to); editor.setSelection({ startLineNumber: s.lineNumber, startColumn: s.column, endLineNumber: e.lineNumber, endColumn: e.column }); editor.focus(); } };
