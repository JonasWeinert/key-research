// Drag bookkeeping for drop zones: when a drag ends, and when a target inside a zone took it.
/**
 * Runs `end` when a drag ends, however it ends: dropped anywhere in the window, also on a target
 * that stops the event (a sidebar row stops it so the window doesn't take it too), dragged out of
 * the window or cancelled with Escape (both a dragleave to nowhere, as is moving onto a reader or
 * web page, which are views of their own). A drop zone's highlight goes with it. The listeners
 * capture on the window, ahead of every target. Answers the unsubscribe.
 */
export function onDragEnded(end: () => void): () => void {
  const leave = (e: DragEvent) => {
    if (!e.relatedTarget) end();
  };
  window.addEventListener("drop", end, true);
  window.addEventListener("dragend", end, true);
  window.addEventListener("dragleave", leave, true);
  return () => {
    window.removeEventListener("drop", end, true);
    window.removeEventListener("dragend", end, true);
    window.removeEventListener("dragleave", leave, true);
  };
}

/**
 * For a drop zone with targets inside it that take a drag and stop it (the window around the
 * sidebar, the sidebar tree around a linked folder's rows): `capture` goes on the zone's
 * onDragOverCapture and `took` first thing in its onDragOver. A dragover that a target inside
 * stopped never reaches the zone's own handler: `passed` then runs, so the zone's highlight
 * doesn't stay up beside (or under) the target's.
 */
export function dragPassedOn(passed: () => void) {
  let reached: Event | undefined;
  return {
    capture(e: { nativeEvent: Event }) {
      const event = e.nativeEvent;
      // After the event has gone all the way (the zone's own handler runs after its targets').
      setTimeout(() => reached !== event && passed());
    },
    took(e: { nativeEvent: Event }) {
      reached = e.nativeEvent;
    },
  };
}
