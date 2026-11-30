// Overleaf's editor as the extension meets it: real CodeMirror 6 (`.cm-content` → `cmTile`),
// the IDE's file tree (`ul[role=tree] > li[role=treeitem][aria-label][aria-selected]` with
// `.entity > .entity-name > button.item-name-button`) and one EditorView whose state is swapped
// when another file opens, after a short load, as Overleaf does. No Overleaf code is used.
import { EditorState } from '@codemirror/state';
import { EditorView, keymap, lineNumbers } from '@codemirror/view';
import { history, historyKeymap, defaultKeymap } from '@codemirror/commands';
const params = new URLSearchParams(location.search);
const files = { 'main.tex': '\\documentclass{article}\n\\begin{document}\nEarlier work \\citep[p.~4]{roe2020} shows this.\n\nNew evidence \n\\bibliography{references}\n\\end{document}\n' };
if (!params.has('nobib')) files['references.bib'] = '@article{roe2020,\n  title = {Older evidence},\n  author = {Roe, R.},\n  year = {2020}\n}\n';
document.body.innerHTML = `<div id="ide-root" class="ide-react-main"><nav class="file-tree" aria-label="File tree"><div class="file-tree-inner"><ul class="file-tree-list" role="tree" aria-label="Project files">${Object.keys(files).map(name => `<li role="treeitem" aria-label="${name}" aria-selected="${name === 'main.tex'}" class="${name === 'main.tex' ? 'selected' : ''}"><div class="entity"><div class="entity-name entity-name-react"><button class="item-name-button"><span>${name}</span></button></div></div></li>`).join('')}</ul></div></nav>
<div class="ide-react-editor-content"><div id="panel-source-editor"><div class="source-editor"></div></div></div><div class="cm-dialog-holder" hidden></div></div>`;
const states = new Map(), extensions = name => [lineNumbers(), history(), keymap.of([...defaultKeymap, ...historyKeymap]), EditorState.readOnly.of(params.has('readonly') && name.endsWith('.bib')), EditorView.editable.of(!(params.has('readonly') && name.endsWith('.bib')))];
for (const [name, text] of Object.entries(files)) states.set(name, EditorState.create({ doc: text, extensions: extensions(name) }));
const view = new EditorView({ state: states.get('main.tex'), parent: document.querySelector('.source-editor') });
// A second, unrelated CM6 view elsewhere on the page (Overleaf has small ones in dialogs).
new EditorView({ doc: 'search', parent: document.querySelector('.cm-dialog-holder') });
let current = 'main.tex';
for (const li of document.querySelectorAll('li[role=treeitem]')) li.querySelector('.entity').addEventListener('click', () => {
  const name = li.getAttribute('aria-label'); if (name === current) return;
  states.set(current, view.state);
  for (const other of document.querySelectorAll('li[role=treeitem]')) { other.setAttribute('aria-selected', String(other === li)); other.classList.toggle('selected', other === li); }
  setTimeout(() => { current = name; view.setState(states.get(name)); }, 40);
});
view.dispatch({ selection: { anchor: files['main.tex'].indexOf('New evidence ') + 13 } });
globalThis.fixture = { view, current: () => current, text: name => name === current || !name ? view.state.doc.toString() : states.get(name).doc.toString(), edit: (name, text) => states.set(name, EditorState.create({ doc: text, extensions: extensions(name) })) };
