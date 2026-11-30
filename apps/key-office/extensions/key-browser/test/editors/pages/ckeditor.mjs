import { ClassicEditor, Essentials, Paragraph, Bold, Italic, Link, Heading } from 'ckeditor5';
const editor = await ClassicEditor.create(document.querySelector('#editor'), { licenseKey: 'GPL', plugins: [Essentials, Paragraph, Bold, Italic, Link, Heading], toolbar: [], initialData: '<p>Before replace after</p>' });
globalThis.fixture = { text: () => [...editor.model.document.getRoot().getChildren()].map(p => [...p.getChildren()].map(t => t.data ?? '').join('')).join('\n'), html: () => editor.getData(),
  select: (from, to) => editor.model.change(w => { const p = editor.model.document.getRoot().getChild(0); w.setSelection(w.createRange(w.createPositionAt(p, from), w.createPositionAt(p, to))); }) };
