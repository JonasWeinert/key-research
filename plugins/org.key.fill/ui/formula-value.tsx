// How a formula's value shows (the cells' and the review's values), from the library
// through its seam; nothing while it is off.
import type { ComponentProps } from "react";
import { useSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import type { DatabasesFormula } from "../../../apps/key-office/apps/key/src/renderer/formula-display";

export function FormulaValue(props: ComponentProps<DatabasesFormula["FormulaValue"]>) {
  const Value = useSeam<DatabasesFormula>("org.key.library.formula")?.FormulaValue;
  return Value ? <Value {...props} /> : null;
}
