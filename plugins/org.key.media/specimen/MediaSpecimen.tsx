import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { MediaImageViewer } from "../ui/MediaImageViewer";
import { MediaVideoViewer } from "../ui/MediaVideoViewer";
import { MediaTranscript } from "../ui/MediaTranscript";
import { MediaAnnotations, type AnnotationDraft } from "../ui/MediaAnnotations";
import type { MediaAnnotation, TimeAnchor } from "../ui/media-types";
import "../../../apps/key-office/apps/key/src/renderer/native.css";
import "./media-specimen.css";
const theme = new URLSearchParams(location.search).get("theme") || "light";
document.documentElement.dataset.theme = theme;
const image = "data:image/svg+xml," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600" viewBox="0 0 800 600"><rect width="800" height="600" fill="#f4f0e4"/><text x="60" y="80" font-family="Georgia" font-size="32" fill="#343d40">Field observations · specimen 04</text><path d="M60 140H740M60 470H740" stroke="#aeb8b3"/><circle cx="260" cy="305" r="110" fill="#bbcfbf"/><circle cx="520" cy="305" r="110" fill="#d5ba94"/><circle cx="260" cy="305" r="45" fill="#749587"/><circle cx="520" cy="305" r="45" fill="#ae8c63"/><text x="200" y="520" font-size="21" font-family="Georgia" fill="#343d40">Sample A</text><text x="460" y="520" font-size="21" font-family="Georgia" fill="#343d40">Sample B</text></svg>`);
const cues = [{ start: 0, end: 4, text: "Two samples are compared under the same conditions." }, { start: 4, end: 8, text: "The first sample has a wider central region." }, { start: 8, end: 12, text: "Record the region and link this observation to the source note." }];
function Specimen() {
    const [imageAnnotations, setImageAnnotations] = useState<MediaAnnotation[]>([{ id: "region-a", documentId: "image", anchor: { kind: "region", x: .18, y: .32, width: .29, height: .36 }, text: "Sample A", comment: "Compare the central region with sample B.", color: "orange", createdAt: 1, updatedAt: 1 }]);
    const [videoAnnotations, setVideoAnnotations] = useState<MediaAnnotation[]>([{ id: "time-a", documentId: "video", anchor: { kind: "time", start: 4, end: 8 }, text: cues[1].text, comment: "The comparison starts here.", color: "orange", createdAt: 1, updatedAt: 1 }]);
    const [imageDraft, setImageDraft] = useState<AnnotationDraft>(), [videoDraft, setVideoDraft] = useState<AnnotationDraft>(), [time, setTime] = useState(0), [seek, setSeek] = useState<TimeAnchor>(), [message, setMessage] = useState("");
    return <main className="media-specimen"><header><p>Key · Source readers</p><h1>Observe, annotate, return</h1><p>Offline image and video fixtures. All writes stay in this specimen.</p></header><div className="media-specimen-grid">
 <article data-testid="image"><h2>Image · Field observations</h2><MediaImageViewer src={image} title="Two field samples" annotations={imageAnnotations} onSelect={anchor => setImageDraft({ anchor, text: "" })}/><MediaAnnotations sourceId="image" annotations={imageAnnotations} draft={imageDraft} onCloseDraft={() => setImageDraft(undefined)} onSave={async (a) => setImageAnnotations(list => [...list.filter(v => v.id !== a.id), a])} onDelete={async (id) => setImageAnnotations(list => list.filter(a => a.id !== id))} onReveal={() => { }} onCopy={async () => setMessage("Image anchor link copied")}/></article>
 <article data-testid="video"><h2>Video · Comparing samples</h2><MediaVideoViewer title="Sample comparison" playback={{ mode: "video", url: new URL("./media-fixtures/sample.webm", import.meta.url).href }} onTime={setTime} seek={seek} onAnnotate={anchor => setVideoDraft({ anchor, text: "" })}/><MediaTranscript cues={cues} time={time} onSeek={setSeek} onAnnotate={(anchor, text) => setVideoDraft({ anchor, text })}/><MediaAnnotations sourceId="video" annotations={videoAnnotations} draft={videoDraft} onCloseDraft={() => setVideoDraft(undefined)} onSave={async (a) => setVideoAnnotations(list => [...list.filter(v => v.id !== a.id), a])} onDelete={async (id) => setVideoAnnotations(list => list.filter(a => a.id !== id))} onReveal={a => { if (a.anchor.kind === "time")
        setSeek({ ...a.anchor }); }} onCopy={async () => setMessage("Time anchor link copied")}/></article>
 </div><output role="status">{message}</output></main>;
}
createRoot(document.getElementById("root")!).render(<Specimen />);
