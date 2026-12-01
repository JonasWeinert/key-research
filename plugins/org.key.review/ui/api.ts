// What org.key.review offers other plugins' UI, through renderer seams (contributions/seams.ts).
// Consumers import these types only (`import type`), never the package's modules.
import type { ComponentType } from "react";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";

/** `org.key.review.source`: on a library source's page, the reviews it is in (linked records
 *  sharing its full text, with what differs) and records that may be it, to confirm. */
export interface ReviewSource {
  ReviewLinks: ComponentType<{ invoke: Invoke; workspaceId: string; sourceId: string }>;
}

/** `org.key.review.send`: "Send to review…" for a database search run's results (all, or the
 *  chosen works' keys). */
export interface ReviewSend {
  SendRunToReview: ComponentType<{ invoke: Invoke; workspaceId: string; runId: string; keys?: string[]; label: string }>;
}

/** `org.key.review.viewer`: who the window acts as in the review a database belongs to, so a
 *  database page opened on one of a review's databases reads its blind person cells as that
 *  reviewer sees them (undefined: not a review's database). */
export interface ReviewViewer {
  viewerFor(workspaceId: string, databaseId: string): Promise<string | undefined>;
}

/** Review v2's typed calls (org.key.review.v2): other plugins reach the review through this seam. */
export type { ReviewV2 } from "./review-v2";
export type ReviewV2Seam = { client(workspaceId: string): import("./review-v2").ReviewV2 };
