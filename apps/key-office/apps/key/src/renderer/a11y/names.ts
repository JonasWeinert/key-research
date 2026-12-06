// F10: the accessible-name check. Every control a person can operate (and so every control that
// runs an action) must have a name a screen reader can say: its text, aria-label,
// aria-labelledby, a <label>, alt text, or a title. The specimen tests run it over the surfaces
// they draw (action-controls-specimen.test.tsx), so a control added without a name fails there.

const CONTROLS = 'button, a[href], input:not([type="hidden"]), select, textarea, summary, [role="button"], [role="link"], [role="checkbox"], [role="switch"], [role="radio"], [role="tab"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="option"], [role="combobox"], [role="slider"], [role="spinbutton"], [role="searchbox"], [role="textbox"], [contenteditable="true"]';

const text = (el: Element | null | undefined) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();

/** The name assistive tech would give `el` (a simplified accessible-name computation). */
export function accessibleName(el: Element): string {
  const labelledby = el.getAttribute("aria-labelledby");
  if (labelledby) {
    const name = labelledby
      .split(/\s+/)
      .map((id) => text(el.ownerDocument.getElementById(id)))
      .join(" ")
      .trim();
    if (name) return name;
  }
  const aria = el.getAttribute("aria-label")?.trim();
  if (aria) return aria;
  if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) {
    const labels = el.labels ? [...el.labels].map(text).join(" ").trim() : "";
    if (labels) return labels;
    if (el instanceof HTMLInputElement && ["button", "submit", "reset"].includes(el.type) && el.value) return el.value;
    if (el instanceof HTMLInputElement && el.type === "image" && el.alt) return el.alt;
  }
  // Content: text and images' alt text.
  const content = [text(el), ...[...el.querySelectorAll("img[alt], [role=img][aria-label]")].map((i) => i.getAttribute("alt") ?? i.getAttribute("aria-label") ?? "")].join(" ").trim();
  if (content && !(el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement)) return content;
  if (el instanceof HTMLSelectElement && el.selectedOptions[0]) return "";
  const title = el.getAttribute("title")?.trim();
  if (title) return title;
  const placeholder = el.getAttribute("placeholder")?.trim();
  return placeholder ?? "";
}

/** The operable controls under `root` that have no accessible name, described for a test failure. */
export function unnamedControls(root: ParentNode): string[] {
  return [...root.querySelectorAll(CONTROLS)]
    .filter((el) => !el.closest("[hidden], [aria-hidden='true'], [inert]") && !(el as HTMLElement).hasAttribute("disabled"))
    .filter((el) => !accessibleName(el))
    .map((el) => el.outerHTML.slice(0, 160));
}
