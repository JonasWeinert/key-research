import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import Link from '@tiptap/extension-link';
const editor = new Editor({ element: document.querySelector('#editor'), extensions: [StarterKit.configure({ link: false }), Link.configure({ openOnClick: false })], content: '<p>Before replace after</p>' });
globalThis.fixture = { text: () => editor.state.doc.textContent, html: () => editor.getHTML(), select: (from, to) => editor.commands.setTextSelection({ from: from + 1, to: to + 1 }) };
