import { useEffect, useRef, type RefObject } from "react";
import { registerNavigation, type NavigationAdapter } from "./navigation";
export function useNavigation(root: RefObject<HTMLElement | null>, adapter: NavigationAdapter) {
  const current = useRef(adapter); current.current = adapter;
  useEffect(() => {
    if (!root.current) return;
    return registerNavigation(root.current, { perform: intent => current.current.perform(intent) });
  });
}
