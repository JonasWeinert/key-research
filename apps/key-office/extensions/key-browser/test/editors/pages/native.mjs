// A textarea and a plain contenteditable, as on most sites and in Gmail's composer.
const area = document.createElement('textarea'); area.value = 'Before replace after'; area.setAttribute('aria-label', 'Draft');
const rich = document.createElement('div'); rich.contentEditable = 'true'; rich.setAttribute('aria-label', 'Rich draft'); rich.innerHTML = '<p><b>Before </b>replace<i> after</i></p>';
document.querySelector('#editor').append(area, rich);
globalThis.fixture = { text: () => area.value, rich: () => rich.textContent, html: () => rich.innerHTML };
