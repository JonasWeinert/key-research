// The review's places for the `documents.insertTargets` seam: Overleaf and Google Docs through
// Key's browser extension (the browser bridge's outbox, `review.outbox.put`), and Copy. Word
// documents and notes come from their own plugins.
import { copyPayload, extensionBlock, type InsertPayload, type InsertTargetProvider } from "../../../../apps/key-office/apps/key/src/renderer/contributions/insert-targets";
import { errorText, reviewCalls } from "./model";

/** The extension's block insert through the browser bridge's outbox: the paired extension pulls
 *  the block and places it at the cursor of the open document; Key follows it until it is placed.
 *  With no browser connected (or the bridge off) the block goes on the clipboard instead. */
function sendToExtension(editor: "overleaf" | "googleDocs") {
  return async (p: InsertPayload, { workspaceId }: { workspaceId: string }) => {
    const calls = reviewCalls(workspaceId);
    try {
      const put = await calls.outboxPut(extensionBlock(p), { editor });
      if (put.connected) {
        for (let i = 0; i < 40; i++) {
          await new Promise((r) => setTimeout(r, 500));
          const s = await calls.outboxStatus(put.id);
          if (s.state === "inserted") return editor === "overleaf" ? "Inserted at the cursor in Overleaf" : "Pasted at the cursor in Google Docs";
          if (s.state === "failed" || s.state === "expired") throw Error(s.detail || "The browser could not insert it");
        }
        return "Sent to the browser: it goes in when the document is open there";
      }
    } catch (e) {
      await copyPayload(p);
      return `${errorText(e)} Copied to the clipboard instead.`;
    }
    await copyPayload(p);
    return "No browser with the Key extension is connected. Copied to the clipboard: paste it into the document.";
  };
}

export const browserInsertTargets: InsertTargetProvider = {
  places: () => [
    { id: "latex", label: "Overleaf (LaTeX)", detail: "Through Key’s browser extension, at the cursor in the open .tex file", icon: "overleaf", target: "latex", run: sendToExtension("overleaf") },
    { id: "googleDocs", label: "Google Docs", detail: "Through Key’s browser extension, pasted at the cursor", icon: "globe", target: "googleDocs", run: sendToExtension("googleDocs") },
  ],
};

export const copyInsertTarget: InsertTargetProvider = {
  places: () => [{ id: "copy", label: "Copy", detail: "HTML and plain text on the clipboard", icon: "copy", target: "generic", run: copyPayload }],
};
