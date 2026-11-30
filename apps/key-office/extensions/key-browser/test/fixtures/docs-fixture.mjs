import '../../../../apps/key/src/renderer/native.css';
import './service-fixtures.css';
const theme = new URLSearchParams(location.search).get('theme'); document.documentElement.dataset.theme = theme === 'dark' ? 'dark' : 'light';
const frame = document.querySelector('.docs-texteventtarget-iframe'), inner = frame.contentDocument;
inner.body.innerHTML = '<div contenteditable="true" role="textbox" aria-label="Hidden Docs input"></div>';
const target = inner.querySelector('[contenteditable]'), pastes = [];
target.addEventListener('paste', event => {
  event.preventDefault();
  const record = { text: event.clipboardData.getData('text/plain'), html: event.clipboardData.getData('text/html'), focused: inner.activeElement === target, trusted: event.isTrusted };
  pastes.push(record);
  const received = document.querySelector('#received-paste'); received.innerHTML = record.html;
});
globalThis.docsFixture = { target, pastes };
