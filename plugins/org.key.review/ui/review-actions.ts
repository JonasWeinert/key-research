/** Typed review calls: each review command is the manifest's action named after it
 *  (`review_decide` is `library.review.decide`), decided by the kernel and run by the package's
 *  crate in the workspace host, or by its main half (AI suggestions, a full text's bytes). No
 *  data logic or legacy fallback here. */
import { bridge } from "../../../apps/key-office/apps/key/src/renderer/library-api";

export type ReviewAction = `library.review.${string}`;
export function reviewAction<T = unknown>(workspaceId: string, action: ReviewAction, params: Record<string, unknown> = {}): Promise<T> {
  return bridge().action<T>(action, { workspaceId, ...params });
}
