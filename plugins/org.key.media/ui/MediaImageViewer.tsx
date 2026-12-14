import { registerSurfaceCommands } from "../../../apps/key-office/apps/key/src/renderer/commands/surface-commands";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import React, { useEffect, useRef, useState } from "react";
import { fitScale, focusRegion, imagePoint, initialImageView, regionBetween, zoomImage } from "./media-image";
import type { MediaAnnotation, RegionAnchor } from "./media-types";
import "./media.css";
export function MediaImageViewer({ src, title, width = 800, height = 600, annotations = [], focus, onSelect, onReveal }: {
    src: string;
    title: string;
    width?: number;
    height?: number;
    annotations?: MediaAnnotation[];
    focus?: RegionAnchor;
    onSelect?: (a: RegionAnchor) => void;
    onReveal?: (a: MediaAnnotation) => void;
}) {
    const [view, setView] = useState(initialImageView), [size, setSize] = useState({ width, height }), [viewport, setViewport] = useState({ width: 800, height: 450 });
    const [select, setSelect] = useState(false), [draft, setDraft] = useState<RegionAnchor>(), [error, setError] = useState("");
    const element = useRef<HTMLDivElement>(null);
    const drag = useRef<{
        x: number;
        y: number;
        panX: number;
        panY: number;
        start: {
            x: number;
            y: number;
        };
    } | undefined>(undefined);
    useEffect(() => { const el = element.current; if (!el)
        return; const observer = new ResizeObserver(() => { const r = el.getBoundingClientRect(); if (r.width && r.height)
        setViewport({ width: r.width, height: r.height }); }); observer.observe(el); return () => observer.disconnect(); }, []);
    useEffect(() => { setView(initialImageView); setError(""); setSize({ width, height }); }, [src, width, height]);
    useEffect(() => { if (focus)
        setView(v => focusRegion(v, focus, size.width, size.height, viewport.width, viewport.height)); }, [focus, size.width, size.height, viewport.width, viewport.height]);
    useEffect(() => {
        const specs = [
            { id: "media.image.zoomIn", title: "Zoom in", keys: ["Plus", "="], run: () => setView(v => zoomImage(v, 1.25)) },
            { id: "media.image.zoomOut", title: "Zoom out", keys: ["-"], run: () => setView(v => zoomImage(v, 1 / 1.25)) },
            { id: "media.image.fit", title: "Fit image", keys: ["0"], run: () => setView(v => ({ ...initialImageView, rotation: v.rotation })) },
            { id: "media.image.rotate", title: "Rotate image", keys: ["r"], run: () => setView(v => ({ ...v, rotation: (v.rotation + 90) % 360, panX: 0, panY: 0 })) },
            { id: "media.image.annotate", title: "Annotate region", keys: ["a"], enabled: () => !!onSelect, run: () => setSelect(value => !value) },
        ];
        return registerSurfaceCommands("media.image", element.current!.closest("section")!, specs.map(s => ({ ...s, category: "Media", keys: { mac: s.keys, windows: s.keys, linux: s.keys } })));
    }, [onSelect]);
    const point = (event: React.PointerEvent) => { const r = element.current!.getBoundingClientRect(); return imagePoint(event.clientX - r.left, event.clientY - r.top, size.width, size.height, viewport.width, viewport.height, view); };
    const scale = fitScale(size.width, size.height, viewport.width, viewport.height, view.rotation) * view.zoom;
    return <section className="kx-media" aria-label="Image reader">
    <div className="kx-media-toolbar" role="toolbar" aria-label="Image controls">
      <button onClick={() => setView(v => zoomImage(v, 1 / 1.25))} data-command-id="media.image.zoomOut" aria-label="Zoom out"><Icon name="zoomOut" size={14} /></button><output aria-label="Image zoom">{Math.round(view.zoom * 100)}%</output><button onClick={() => setView(v => zoomImage(v, 1.25))} data-command-id="media.image.zoomIn" aria-label="Zoom in"><Icon name="zoomIn" size={14} /></button>
      <button onClick={() => setView(v => ({ ...initialImageView, rotation: v.rotation }))} data-command-id="media.image.fit">Fit</button><button onClick={() => setView(v => ({ ...v, rotation: (v.rotation + 90) % 360, panX: 0, panY: 0 }))} data-command-id="media.image.rotate">Rotate</button>
      {onSelect && <button data-command-id="media.image.annotate" aria-pressed={select} onClick={() => setSelect(v => !v)}>Annotate region</button>}
    </div>
    <div className="kx-media-image-viewport" ref={element} tabIndex={0} aria-label="Image canvas" data-selecting={select} onKeyDown={e => { if (e.key === "+" || e.key === "=")
        setView(v => zoomImage(v, 1.25));
    else if (e.key === "-")
        setView(v => zoomImage(v, 1 / 1.25));
    else if (e.key === "0")
        setView(v => ({ ...initialImageView, rotation: v.rotation }));
    else if (e.key === "r")
        setView(v => ({ ...v, rotation: (v.rotation + 90) % 360, panX: 0, panY: 0 }));
    else if (e.key === "Escape") {
        setDraft(undefined);
        drag.current = undefined;
    }
    else
        return; e.preventDefault(); }} onPointerDown={e => { if (e.button !== 0)
        return; if ((e.target as HTMLElement).closest("button"))
        return; e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, y: e.clientY, panX: view.panX, panY: view.panY, start: point(e) }; }} onPointerMove={e => { const d = drag.current; if (!d)
        return; if (select)
        setDraft(regionBetween(d.start, point(e)));
    else
        setView(v => ({ ...v, panX: d.panX + e.clientX - d.x, panY: d.panY + e.clientY - d.y })); }} onPointerUp={e => { const d = drag.current; if (d && select) {
        const a = regionBetween(d.start, point(e));
        if (a)
            onSelect?.(a);
    } drag.current = undefined; setDraft(undefined); if (e.currentTarget.hasPointerCapture(e.pointerId))
        e.currentTarget.releasePointerCapture(e.pointerId); }} onPointerCancel={() => { drag.current = undefined; setDraft(undefined); }}>
      <div className="kx-media-image-stage" style={{ width: size.width * scale, height: size.height * scale, left: `calc(50% + ${view.panX}px)`, top: `calc(50% + ${view.panY}px)`, transform: `translate(-50%, -50%) rotate(${view.rotation}deg)` }}>
        <img src={src} alt={title} draggable={false} onLoad={e => { const i = e.currentTarget; if (i.naturalWidth && i.naturalHeight)
        setSize({ width: i.naturalWidth, height: i.naturalHeight }); }} onError={() => setError("This image format cannot be displayed. Open the original file to view it.")}/>
        {annotations.filter(a => a.anchor.kind === "region").map(a => { const r = a.anchor as RegionAnchor; return <button key={a.id} className="kx-media-region" style={{ left: `${r.x * 100}%`, top: `${r.y * 100}%`, width: `${r.width * 100}%`, height: `${r.height * 100}%` }} aria-label={a.comment || a.text || "Image annotation"} onClick={() => onReveal?.(a)}/>; })}
        {draft && <span className="kx-media-region" style={{ left: `${draft.x * 100}%`, top: `${draft.y * 100}%`, width: `${draft.width * 100}%`, height: `${draft.height * 100}%` }}/>}
      </div>
    </div>{error && <p role="alert">{error}</p>}
  </section>;
}
