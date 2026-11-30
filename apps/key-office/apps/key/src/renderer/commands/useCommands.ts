import { useEffect, useRef } from "react";
import { commandRegistry, type CommandSpec } from "./registry";
/** Mount lifetime metadata with callbacks that follow the current render. */
export function useCommands(specs: readonly CommandSpec[]) {
  const latest = useRef(specs); latest.current = specs;
  const signature = JSON.stringify(specs.map(({ run: _run, enabled: _enabled, ...meta }) => meta));
  useEffect(() => {
    const disposers = latest.current.map(spec => commandRegistry.register({
      ...spec, enabled: context => latest.current.find(next => next.id === spec.id)?.enabled?.(context) ?? true,
      run: context => latest.current.find(next => next.id === spec.id)?.run(context),
    }));
    return () => disposers.forEach(dispose => dispose());
  }, [signature]);
}
