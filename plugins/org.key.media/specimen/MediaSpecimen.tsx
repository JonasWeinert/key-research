import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { MediaImageViewer } from "../ui/MediaImageViewer";
import { MediaVideoReader } from "../ui/MediaVideoReader";
import { MediaAnnotations, type AnnotationDraft } from "../ui/MediaAnnotations";
import type { MediaAnnotation } from "../ui/media-types";
import "../../../apps/key-office/packages/design-system/src/styles.css";
import "../../../apps/key-office/apps/key/src/renderer/native.css";
import "./media-specimen.css";
const theme = new URLSearchParams(location.search).get("theme") || "light";
document.documentElement.dataset.theme = theme;
const image = "data:image/svg+xml," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600" viewBox="0 0 800 600"><rect width="800" height="600" fill="#f4f0e4"/><text x="60" y="80" font-family="Georgia" font-size="32" fill="#343d40">Field observations · specimen 04</text><path d="M60 140H740M60 470H740" stroke="#aeb8b3"/><circle cx="260" cy="305" r="110" fill="#bbcfbf"/><circle cx="520" cy="305" r="110" fill="#d5ba94"/><circle cx="260" cy="305" r="45" fill="#749587"/><circle cx="520" cy="305" r="45" fill="#ae8c63"/><text x="200" y="520" font-size="21" font-family="Georgia" fill="#343d40">Sample A</text><text x="460" y="520" font-size="21" font-family="Georgia" fill="#343d40">Sample B</text></svg>`);
const cues = [{ start: 0, end: 2, text: "Two samples are compared under the same conditions." }, { start: 2, end: 4, text: "Both are lit from the left and filmed at the same exposure." }, { start: 4, end: 6, text: "The first sample has a wider central region." }, { start: 6, end: 8, text: "Notice how the band narrows toward the lower edge." }, { start: 8, end: 10, text: "Record the region and link this observation to the source note." }, { start: 10, end: 12, text: "The second run repeats the comparison at half speed." }];
function Specimen() {
    const [imageAnnotations, setImageAnnotations] = useState<MediaAnnotation[]>([{ id: "region-a", documentId: "image", anchor: { kind: "region", x: .18, y: .32, width: .29, height: .36 }, text: "Sample A", comment: "Compare the central region with sample B.", color: "orange", createdAt: 1, updatedAt: 1 }]);
    const [videoAnnotations, setVideoAnnotations] = useState<MediaAnnotation[]>([{ id: "time-a", documentId: "video", anchor: { kind: "time", start: 4, end: 8 }, text: `${cues[2].text} ${cues[3].text}`, comment: "The comparison starts here.", color: "orange", createdAt: Date.now() - 86400000, updatedAt: Date.now() - 86400000 }]);
    const [imageDraft, setImageDraft] = useState<AnnotationDraft>(), [message, setMessage] = useState("");
    return <main className="media-specimen"><header><p>Key · Source readers</p><h1>Observe, annotate, return</h1><p>Offline image and video fixtures. All writes stay in this specimen.</p></header><div className="media-specimen-grid">
 <article data-testid="image"><h2>Image · Field observations</h2><MediaImageViewer src={image} title="Two field samples" annotations={imageAnnotations} onSelect={anchor => setImageDraft({ anchor, text: "" })}/><MediaAnnotations sourceId="image" annotations={imageAnnotations} draft={imageDraft} onCloseDraft={() => setImageDraft(undefined)} onSave={async (a) => setImageAnnotations(list => [...list.filter(v => v.id !== a.id), a])} onDelete={async (id) => setImageAnnotations(list => list.filter(a => a.id !== id))} onReveal={() => { }} onCopy={async () => setMessage("Image anchor link copied")}/></article>
 <article data-testid="video" className="media-specimen-video"><h2>Video · Comparing samples</h2><div className="media-specimen-video-frame"><MediaVideoReader sourceId="video" title="Sample comparison" playback={{ mode: "video", url: new URL("./media-fixtures/sample.webm", import.meta.url).href }} media={{ rotation: 0, duration: 12, captions: cues }} annotations={videoAnnotations}
   details={<div className="media-specimen-details"><h3>Comparing samples</h3><p>Video · WebM, 0:12</p><p>The source page sits here, as the panel's Details.</p></div>}
   onSave={async (a) => setVideoAnnotations(list => [...list.filter(v => v.id !== a.id), a])} onDelete={async (id) => setVideoAnnotations(list => list.filter(a => a.id !== id))} onCopy={async () => setMessage("Time anchor link copied")} onCopyAnchor={async () => setMessage("Time anchor link copied")} onImport={() => setMessage("Captions imported")}/></div></article>
 </div><output role="status">{message}</output></main>;
}
createRoot(document.getElementById("root")!).render(<Specimen />);
