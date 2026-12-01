import type { RegionAnchor } from "./media-types";
export interface ImageView {
    zoom: number;
    rotation: number;
    panX: number;
    panY: number;
}
export const initialImageView: ImageView = { zoom: 1, rotation: 0, panX: 0, panY: 0 };
export function fitScale(width: number, height: number, vw: number, vh: number, rotation: number) {
    if (![width, height, vw, vh].every(n => Number.isFinite(n) && n > 0))
        return 1;
    const swap = rotation % 180 !== 0;
    return Math.min(vw / (swap ? height : width), vh / (swap ? width : height));
}
export function imagePoint(x: number, y: number, width: number, height: number, vw: number, vh: number, view: ImageView) {
    const scale = fitScale(width, height, vw, vh, view.rotation) * view.zoom, angle = -view.rotation * Math.PI / 180;
    const dx = x - vw / 2 - view.panX, dy = y - vh / 2 - view.panY;
    return { x: Math.max(0, Math.min(1, (dx * Math.cos(angle) - dy * Math.sin(angle)) / scale / width + .5)), y: Math.max(0, Math.min(1, (dx * Math.sin(angle) + dy * Math.cos(angle)) / scale / height + .5)) };
}
export function regionBetween(a: {
    x: number;
    y: number;
}, b: {
    x: number;
    y: number;
}): RegionAnchor | undefined {
    const width = Math.abs(a.x - b.x), height = Math.abs(a.y - b.y);
    if (width < .003 || height < .003)
        return;
    return { kind: "region", x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width, height };
}
export const zoomImage = (view: ImageView, factor: number): ImageView => ({ ...view, zoom: Math.max(.1, Math.min(16, view.zoom * factor)) });
export function focusRegion(view: ImageView, region: RegionAnchor, width: number, height: number, vw: number, vh: number): ImageView {
    const zoom = Math.max(1, Math.min(16, .8 / Math.max(region.width, region.height))), scale = fitScale(width, height, vw, vh, view.rotation) * zoom, angle = view.rotation * Math.PI / 180;
    const dx = (region.x + region.width / 2 - .5) * width * scale, dy = (region.y + region.height / 2 - .5) * height * scale;
    return { ...view, zoom, panX: -dx * Math.cos(angle) + dy * Math.sin(angle), panY: -dx * Math.sin(angle) - dy * Math.cos(angle) };
}
