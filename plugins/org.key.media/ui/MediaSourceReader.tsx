import { MEDIA_FOCUS_EVENT, takeMediaFocus } from "./media-open";
import React, { useCallback, useEffect, useState, type ReactNode } from "react";
import { mediaAction } from "./actions";
import type { MediaAnchor, MediaAnnotation, MediaState, TimeAnchor, RegionAnchor } from "./media-types";
import { MediaImageViewer } from "./MediaImageViewer";
import { MediaVideoReader } from "./MediaVideoReader";
import { MediaAnnotations, type AnnotationDraft } from "./MediaAnnotations";
import { safePlayback } from "./media-video";
import { useSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
/** What Media uses of `org.key.transcribe.transcriber` (org.key.transcribe's ui/api.ts), by name. */
interface Transcriber {
    transcribe(workspaceId: string, sourceId: string): Promise<unknown>;
    cancel(workspaceId: string, sourceId: string): Promise<void>;
}
export function MediaSourceReader({ workspaceId, sourceId, initialAnchor, details }: {
    workspaceId: string;
    sourceId: string;
    initialAnchor?: MediaAnchor;
    /** The source page, for a video's Details beside it. */
    details?: ReactNode;
}) {
    const [state, setState] = useState<MediaState>(), [error, setError] = useState(""), [draft, setDraft] = useState<AnnotationDraft>(), [seek, setSeek] = useState<TimeAnchor>(), [focus, setFocus] = useState<RegionAnchor>(), [time, setTime] = useState(0);
    const load = useCallback(async () => { const next = await mediaAction("library.media.get", { workspaceId, id: sourceId }); setState(next); }, [sourceId, workspaceId]);
    useEffect(() => { let cancelled = false; setState(undefined); setError(""); setDraft(undefined); mediaAction("library.media.get", { workspaceId, id: sourceId }).then(s => { if (!cancelled)
        setState(s); }).catch(e => { if (!cancelled)
        setError(String(e)); }); return () => { cancelled = true; }; }, [sourceId, workspaceId]);
    useEffect(() => { if (initialAnchor?.kind === "time")
        setSeek(initialAnchor); if (initialAnchor?.kind === "region")
        setFocus(initialAnchor); }, [initialAnchor]);
    useEffect(() => { const apply = () => { const anchor = takeMediaFocus(workspaceId, sourceId); if (anchor?.kind === "time")
        setSeek(anchor); if (anchor?.kind === "region")
        setFocus(anchor); }; apply(); const listener = (event: Event) => { const detail = (event as CustomEvent).detail; if (detail.workspaceId === workspaceId && detail.sourceId === sourceId)
        apply(); }; window.addEventListener(MEDIA_FOCUS_EVENT, listener); return () => window.removeEventListener(MEDIA_FOCUS_EVENT, listener); }, [workspaceId, sourceId]);
    const reveal = (a: MediaAnnotation) => { if (a.anchor.kind === "time")
        setSeek({ ...a.anchor });
    else
        setFocus({ ...a.anchor }); };
    const save = async (a: MediaAnnotation) => { await mediaAction("library.media.annotations", { workspaceId, id: sourceId, upserts: [a], deleted: [] }); await load(); };
    const remove = async (id: string) => { await mediaAction("library.media.annotations", { workspaceId, id: sourceId, upserts: [], deleted: [id] }); await load(); };
    const copyAnchor = async (anchor: MediaAnchor) => { const link = await mediaAction("library.media.link", { workspaceId, id: sourceId, anchor }); await navigator.clipboard.writeText(link); };
    const copy = (a: MediaAnnotation) => copyAnchor(a.anchor);
    const importCaptions = async (file: File) => { try {
        if (file.size > 4 * 1024 * 1024)
            throw new Error("Captions exceed 4 MiB");
        const captions = await mediaAction("library.media.parseCaptions", { workspaceId, text: await file.text() });
        await mediaAction("library.media.save", { workspaceId, id: sourceId, media: { ...state!.media, captions } });
        await load();
        setError("");
    }
    catch (e) {
        setError(String(e));
    } };
    // Transcribe (org.key.transcribe, while it is on): the file's speech, recognised on this computer.
    const transcriber = useSeam<Transcriber>("org.key.transcribe.transcriber");
    const transcribe = async () => { try {
        await transcriber!.transcribe(workspaceId, sourceId);
        await load();
        setError("");
    }
    catch (e) {
        setError(String(e));
    } };
    const cancelTranscribe = () => void transcriber?.cancel(workspaceId, sourceId);
    if (!state)
        return error ? <p role="alert">{error}</p> : null;
    const { source, media, annotations } = state, src = `key-media://${workspaceId.toLowerCase()}/source/${encodeURIComponent(source.id)}`;
    const playback = source.filePath ? { mode: "video" as const, url: src } : safePlayback(source.properties.mediaPlayback);
    if (source.kind !== "image")
        return playback
            ? <div className="kx-mv-host" data-source-id={sourceId}><MediaVideoReader sourceId={sourceId} title={source.title || "Video"} playback={playback} media={media} annotations={annotations} seek={seek} details={details} onSave={save} onDelete={remove} onCopy={copy} onCopyAnchor={copyAnchor} onImport={f => void importCaptions(f)} transcribe={transcriber && source.filePath ? { run: transcribe, cancel: cancelTranscribe } : undefined} cannotTranscribe={transcriber && !source.filePath ? "This online video has no captions Key can use, and Key transcribes only files on this Mac." : undefined} />{error && <p role="alert" className="kx-mv-error">{error}</p>}</div>
            : <><div className="kx-media" data-source-id={sourceId}><p role="alert">No playable video is stored for this source.</p></div>{details}</>;
    return <div className="kx-media" data-source-id={sourceId}>
 <MediaImageViewer src={src} title={source.title || "Image"} width={media.width || undefined} height={media.height || undefined} focus={focus} annotations={annotations} onSelect={anchor => setDraft({ anchor, text: "" })} onReveal={reveal}/>
 <MediaAnnotations workspaceId={workspaceId} sourceId={sourceId} annotations={annotations.filter(a => a.anchor?.kind === "region")} draft={draft} onCloseDraft={() => setDraft(undefined)} onSave={save} onDelete={remove} onReveal={reveal} onCopy={copy}/>
 {error && <p role="alert">{error}</p>}
 </div>;
}
