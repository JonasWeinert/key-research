// Overleaf's editor as the extension meets it: real CodeMirror 6 (`.cm-content` → `cmTile`),
// the IDE's file tree as overleaf.com renders it (checked in a signed-in project, 2026-11-30):
// `ul.file-tree-folder-list[role=tree] > div.file-tree-folder-list-inner > li[role=treeitem]
// [aria-label][aria-selected]`, each `.entity > .entity-name > .file-tree-entity-details` with a
// Material Symbols ligature icon ("description", "book_5", "folder") beside `.item-name`; only the
// selected file carries a menu button ("more_vert" "Menu"); a folder nests its files in a
// `ul[role=group]`. One EditorView, not inside any source-editor wrapper, whose state is swapped
// when another file opens, after a short load, as Overleaf does. No Overleaf code is used.
import { EditorState } from '@codemirror/state';
import { EditorView, keymap, lineNumbers } from '@codemirror/view';
import { history, historyKeymap, defaultKeymap } from '@codemirror/commands';
const params = new URLSearchParams(location.search);
const files = { 'main.tex': '\\documentclass{article}\n\\begin{document}\nEarlier work \\citep[p.~4]{roe2020} shows this.\n\nNew evidence \n\\bibliography{references}\n\\end{document}\n' };
if (!params.has('nobib')) files['references.bib'] = '@article{roe2020,\n  title = {Older evidence},\n  author = {Roe, R.},\n  year = {2020}\n}\n';
files['chapters/intro.tex'] = 'Intro chapter\n';
const icon = name => name.endsWith('.bib') ? 'book_5' : 'description';
const label = li => li.getAttribute('aria-label');
const menu = '<button type="button" class="entity-menu-toggle btn btn-sm" aria-label="Menu"><span class="material-symbols" aria-hidden="true">more_vert</span><span class="visually-hidden">Menu</span></button>';
const item = (path, label) => `<li role="treeitem" class="${path === 'main.tex' ? 'selected' : ''}" aria-selected="${path === 'main.tex'}" aria-label="${label}" tabindex="0" data-path="${path}"><div class="entity" role="presentation" draggable="true" data-file-id="${path}" data-file-type="doc"><div class="entity-name entity-name-react" role="presentation"><div class="file-tree-entity-details"><span class="material-symbols file-tree-icon unfilled" aria-hidden="true">${icon(label)}</span><div class="item-name"><span>${label}</span></div></div>${path === 'main.tex' ? menu : ''}</div></div></li>`;
const top = Object.keys(files).filter(name => !name.includes('/')).map(name => item(name, name)).join('');
const folder = `<li role="treeitem" aria-expanded="true" aria-selected="false" aria-label="chapters" tabindex="0"><div class="entity" role="presentation"><div class="entity-name entity-name-react" role="presentation"><div class="file-tree-entity-details"><span class="material-symbols file-tree-icon" aria-hidden="true">folder</span><div class="item-name"><span>chapters</span></div></div></div></div><ul class="list-unstyled file-tree-folder-list" role="group">${item('chapters/intro.tex', 'intro.tex')}</ul></li>`;
document.body.innerHTML = `<div id="ide-root" class="ide-react-main"><nav class="file-tree" aria-label="File tree"><ul class="list-unstyled file-tree-folder-list file-tree-list" role="tree" data-testid="file-tree-list-root"><div class="file-tree-folder-list-inner">${top}${folder}</div></ul></nav>
<div class="ide-react-editor-content"><div class="editor-pane"></div></div><div class="cm-dialog-holder" hidden></div></div>`;
const states = new Map(), extensions = name => [lineNumbers(), history(), keymap.of([...defaultKeymap, ...historyKeymap]), EditorState.readOnly.of(params.has('readonly') && name.endsWith('.bib')), EditorView.editable.of(!(params.has('readonly') && name.endsWith('.bib')))];
for (const [name, text] of Object.entries(files)) states.set(name, EditorState.create({ doc: text, extensions: extensions(name) }));
const view = new EditorView({ state: states.get('main.tex'), parent: document.querySelector('.editor-pane') });
// A second, unrelated CM6 view elsewhere on the page (Overleaf has small ones in dialogs).
new EditorView({ doc: 'search', parent: document.querySelector('.cm-dialog-holder') });
let current = 'main.tex';
// Overleaf's store (window.overleaf.unstable.store): its items flip with the tree at once.
const items = new Map([['editor.open_doc_id', { value: 'main.tex' }], ['editor.open_doc_name', { value: 'main.tex' }]]);
globalThis.overleaf = { unstable: { store: { items } } };
// Clicking a file's name opens it; the menu button opens Overleaf's file menu, never the file.
// As measured on overleaf.com: the tree and the store show the new file at once, the old
// document gets one more transaction, and the shared view takes the new document ~100 ms later.
let menuOpened = 0;
for (const li of document.querySelectorAll('li[role=treeitem][data-path]')) li.querySelector('.entity').addEventListener('click', event => {
  if (event.target.closest('.entity-menu-toggle')) { menuOpened++; return; }
  const name = li.dataset.path; if (name === current) return;
  states.set(current, view.state);
  for (const other of document.querySelectorAll('li[role=treeitem]')) { other.setAttribute('aria-selected', String(other === li)); other.classList.toggle('selected', other === li); other.querySelector(':scope > .entity .entity-menu-toggle')?.remove(); }
  li.querySelector('.entity-name').insertAdjacentHTML('beforeend', menu);
  items.set('editor.open_doc_id', { value: li.querySelector('[data-file-id]').dataset.fileId }); items.set('editor.open_doc_name', { value: label(li) });
  setTimeout(() => view.dispatch({ selection: view.state.selection }), 20);
  setTimeout(() => { current = name; view.setState(states.get(name)); }, 120);
});
view.dispatch({ selection: { anchor: files['main.tex'].indexOf('New evidence ') + 13 } });
globalThis.fixture = { view, menuOpened: () => menuOpened, current: () => current, text: name => name === current || !name ? view.state.doc.toString() : states.get(name).doc.toString(), edit: (name, text) => states.set(name, EditorState.create({ doc: text, extensions: extensions(name) })) };
