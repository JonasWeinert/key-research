/** Typed review calls: each review command is the Rust catalogue action named after it
 *  (`review_decide` is `library.review.decide`). No data logic or legacy fallback here. */
import { bridge } from "../library-api";

export type ReviewAction = `library.review.${string}`;
export function reviewAction<T = unknown>(workspaceId: string, action: ReviewAction, params: Record<string, unknown> = {}): Promise<T> {
  return bridge().action<T>(action, { workspaceId, ...params });
}
