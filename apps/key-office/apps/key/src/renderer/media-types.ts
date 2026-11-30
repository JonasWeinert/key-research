import type { Source } from "./library-api";
export type TimeAnchor = {
    kind: "time";
    start: number;
    end?: number;
};
export type RegionAnchor = {
    kind: "region";
    x: number;
    y: number;
    width: number;
    height: number;
};
export type MediaAnchor = TimeAnchor | RegionAnchor;
export interface Cue {
    start: number;
    end: number;
    text: string;
}
export interface Media {
    duration?: number;
    width?: number;
    height?: number;
    rotation: number;
    captions: Cue[];
}
export interface MediaAnnotation {
    id: string;
    documentId: string;
    anchor: MediaAnchor;
    text: string;
    comment?: string;
    color: string;
    createdAt: number;
    updatedAt: number;
}
export interface MediaState {
    source: Source;
    media: Media;
    annotations: MediaAnnotation[];
}
