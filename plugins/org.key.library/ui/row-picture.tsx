// A video's picture beside its kind icon in list rows: small and 16:9, only once it has one.
import React from "react";
import type { Source } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { durationLabel, sourceDuration, useSourceThumbnail } from "../../../apps/key-office/apps/key/src/renderer/thumbnails";

export function RowPicture({ source }: { source: Source }) {
  const video = source.kind === "video";
  const src = useSourceThumbnail(video ? source : undefined, 360);
  if (!src) return null;
  const d = sourceDuration(source);
  return <img className="kx-row-picture" src={src} alt="" draggable={false} title={d ? durationLabel(d) : undefined} />;
}
