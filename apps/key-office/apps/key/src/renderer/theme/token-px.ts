// A length token read from the live theme, for layout that JS measures (virtualised rows).
// apply-theme.ts announces every applied theme, mode or density with THEME_APPLIED, so the
// value follows a live switch without a reload.
import { useEffect, useState } from "react";

export const THEME_APPLIED = "kx-theme-applied";

/** The token's value in px on the root, or `fallback` when it is unset or not a length. */
export function tokenPx(name: string, fallback: number, doc: Document = document): number {
  const value = parseFloat(doc.defaultView?.getComputedStyle(doc.documentElement).getPropertyValue(name) ?? "");
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

export function useTokenPx(name: string, fallback: number): number {
  const [value, setValue] = useState(() => tokenPx(name, fallback));
  useEffect(() => {
    const read = () => setValue(tokenPx(name, fallback));
    read();
    document.addEventListener(THEME_APPLIED, read);
    return () => document.removeEventListener(THEME_APPLIED, read);
  }, [name, fallback]);
  return value;
}
