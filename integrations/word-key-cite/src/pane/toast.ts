// The editor's messages (Key's toasts), shown one at a time at the pane's foot.
import { useEffect, useSyncExternalStore } from "react";

type Toast = { message: string; kind: "info" | "warning" | "error" };
const listeners = new Set<() => void>();
let current: Toast | null = null;

export function notify(message: string, kind: Toast["kind"] = "info"): void {
  current = message ? { message, kind } : null;
  listeners.forEach((l) => l());
}

export function useToast(): Toast | null {
  const value = useSyncExternalStore(
    (l) => (listeners.add(l), () => void listeners.delete(l)),
    () => current,
  );
  useEffect(() => {
    if (!value) return;
    const t = setTimeout(() => current === value && notify(""), value.kind === "error" ? 9000 : 5000);
    return () => clearTimeout(t);
  }, [value]);
  return value;
}
