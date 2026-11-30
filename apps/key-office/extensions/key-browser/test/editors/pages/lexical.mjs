import { createEditor, $getRoot, $createParagraphNode, $createTextNode, $createRangeSelection, $setSelection } from 'lexical';
import { registerRichText, HeadingNode, QuoteNode } from '@lexical/rich-text';
import { registerHistory, createEmptyHistoryState } from '@lexical/history';
import { LinkNode, AutoLinkNode } from '@lexical/link';
const editor = createEditor({ namespace: 'fixture', nodes: [HeadingNode, QuoteNode, LinkNode, AutoLinkNode], onError: e => { throw e; } });
// Lexical apps (its React ContentEditable included) make the root element editable themselves.
const rootElement = document.querySelector('#editor'); rootElement.contentEditable = 'true'; rootElement.setAttribute('role', 'textbox');
editor.setRootElement(rootElement);
registerRichText(editor); registerHistory(editor, createEmptyHistoryState(), 300);
editor.update(() => { const p = $createParagraphNode(); p.append($createTextNode('Before replace after')); $getRoot().append(p); }, { discrete: true });
globalThis.fixture = { text: () => editor.getEditorState().read(() => $getRoot().getTextContent()), html: () => document.querySelector('#editor').innerHTML,
  select: (from, to) => editor.update(() => { const t = $getRoot().getFirstChild().getFirstChild(); const s = $createRangeSelection(); s.anchor.set(t.getKey(), from, 'text'); s.focus.set(t.getKey(), to, 'text'); $setSelection(s); }, { discrete: true }) };
