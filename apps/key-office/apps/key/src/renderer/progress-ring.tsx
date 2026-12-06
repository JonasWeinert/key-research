// A small progress ring: the status bar's busy items, library rows and the indexing panel.
import { ProgressRing as Ring } from "./motion";

/** A small determinate ring; the plain spinner while the fraction is unknown. The text beside it
 * says what is running, so the ring itself is decoration. */
export function ProgressRing({ fraction, size = 16 }: { fraction?: number; size?: number }) {
  return <Ring className="kx-ring" data-indeterminate={fraction === undefined} value={fraction} size={size} />;
}
