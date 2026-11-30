// Text that truncates shows its full text in a tooltip. One delegated listener for the whole
// window: when the pointer rests on an element whose text is cut (an ellipsis or a line clamp)
// and that has no tooltip of its own, it gets its text as `title`, and loses it again once the
// text fits. The CSS side is `.kx-truncate` and `.kx-clamp-2` / `-3` (or any rule with
// text-overflow: ellipsis or -webkit-line-clamp).
const AUTO = "data-auto-title";

function cut(el: HTMLElement) {
  const css = getComputedStyle(el);
  const clamps = css.webkitLineClamp && css.webkitLineClamp !== "none";
  if (css.textOverflow !== "ellipsis" && !clamps) return null;
  return el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1;
}

/** Installs the tooltips once per document. */
export function showFullTextOnHover(root: Document = document) {
  root.addEventListener(
    "pointerover",
    (e) => {
      for (let el = e.target instanceof HTMLElement ? e.target : null, depth = 0; el && depth < 3; el = el.parentElement, depth++) {
        const truncated = cut(el);
        if (truncated === null) continue;
        const own = el.hasAttribute("title") && !el.hasAttribute(AUTO);
        if (own) return;
        const text = (el.innerText || el.textContent || "").trim();
        if (truncated && text) {
          el.setAttribute("title", text);
          el.setAttribute(AUTO, "");
        } else if (el.hasAttribute(AUTO)) {
          el.removeAttribute("title");
          el.removeAttribute(AUTO);
        }
        return;
      }
    },
    { passive: true },
  );
}
