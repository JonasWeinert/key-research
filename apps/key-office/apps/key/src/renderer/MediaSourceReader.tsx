import { MEDIA_FOCUS_EVENT, takeMediaFocus } from "./media-open";
import React, { useCallback, useEffect, useState } from "react";
import type { Invoke } from "./library-api";
import type { MediaAnchor, MediaAnnotation, MediaState, TimeAnchor, RegionAnchor, Cue } from "./media-types";
import { MediaImageViewer } from "./MediaImageViewer";
import { MediaVideoViewer } from "./MediaVideoViewer";
import { MediaTranscript } from "./MediaTranscript";
import { MediaAnnotations, type AnnotationDraft } from "./MediaAnnotations";
import { safePlayback } from "./media-video";
export function MediaSourceReader({ invoke, workspaceId, sourceId, initialAnchor }: {
    invoke: Invoke;
    workspaceId: string;
    sourceId: string;
    initialAnchor?: MediaAnchor;
}) {
    const [state, setState] = useState<MediaState>(), [error, setError] = useState(""), [draft, setDraft] = useState<AnnotationDraft>(), [seek, setSeek] = useState<TimeAnchor>(), [focus, setFocus] = useState<RegionAnchor>(), [time, setTime] = useState(0);
    const load = useCallback(async () => { const next = await invoke<MediaState>("store_media_get", { id: sourceId }, workspaceId); setState(next); }, [invoke, sourceId, workspaceId]);
    useEffect(() => { let cancelled = false; setState(undefined); setError(""); setDraft(undefined); invoke<MediaState>("store_media_get", { id: sourceId }, workspaceId).then(s => { if (!cancelled)
        setState(s); }).catch(e => { if (!cancelled)
        setError(String(e)); }); return () => { cancelled = true; }; }, [invoke, sourceId, workspaceId]);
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
    const save = async (a: MediaAnnotation) => { await invoke("store_media_annotations", { id: sourceId, upserts: [a], deleted: [] }, workspaceId); await load(); };
    const remove = async (id: string) => { await invoke("store_media_annotations", { id: sourceId, upserts: [], deleted: [id] }, workspaceId); await load(); };
    const copy = async (a: MediaAnnotation) => { const link = await invoke<string>("store_media_link", { id: sourceId, anchor: a.anchor }, workspaceId); await navigator.clipboard.writeText(link); };
    const importCaptions = async (file: File) => { try {
        if (file.size > 4 * 1024 * 1024)
            throw new Error("Captions exceed 4 MiB");
        const captions = await invoke<Cue[]>("store_media_captions_parse", { text: await file.text() }, workspaceId);
        await invoke("store_media_save", { id: sourceId, media: { ...state!.media, captions } }, workspaceId);
        await load();
        setError("");
    }
    catch (e) {
        setError(String(e));
    } };
    if (!state)
        return error ? <p role="alert">{error}</p> : null;
    const { source, media, annotations } = state, src = `key-media://${workspaceId.toLowerCase()}/source/${encodeURIComponent(source.id)}`;
    const playback = source.filePath ? { mode: "video" as const, url: src } : safePlayback(source.properties.mediaPlayback);
    return <div className="kx-media" data-source-id={sourceId}>
 {source.kind === "image" ? <MediaImageViewer src={src} title={source.title || "Image"} width={media.width || undefined} height={media.height || undefined} focus={focus} annotations={annotations} onSelect={anchor => setDraft({ anchor, text: "" })} onReveal={reveal}/> : playback ? <><MediaVideoViewer playback={playback} title={source.title || "Video"} seek={seek} onTime={setTime} onAnnotate={anchor => setDraft({ anchor, text: "" })}/><MediaTranscript cues={media.captions} time={time} onSeek={setSeek} onAnnotate={(anchor, text) => setDraft({ anchor, text })}/><label className="kx-media-caption-import">Import captions <input type="file" accept=".vtt,.srt,text/vtt" onChange={e => { const f = e.currentTarget.files?.[0]; if (f)
        void importCaptions(f); e.currentTarget.value = ""; }}/></label></> : <p role="alert">No playable video is stored for this source.</p>}
 <MediaAnnotations sourceId={sourceId} annotations={annotations.filter(a => a.anchor?.kind === "time" || a.anchor?.kind === "region")} draft={draft} onCloseDraft={() => setDraft(undefined)} onSave={save} onDelete={remove} onReveal={reveal} onCopy={copy}/>
 {error && <p role="alert">{error}</p>}
 </div>;
}
