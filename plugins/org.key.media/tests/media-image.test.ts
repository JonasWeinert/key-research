import { expect, it } from "vitest";
import { fitScale, imagePoint, initialImageView, regionBetween, zoomImage } from "../ui/media-image";
it("maps viewport points through fit, pan, zoom and all rotations", () => {
    expect(fitScale(800, 400, 400, 400, 0)).toBe(.5);
    expect(fitScale(800, 400, 400, 400, 90)).toBe(.5);
    for (const rotation of [0, 90, 180, 270]) {
        const view = { ...initialImageView, rotation, zoom: 2, panX: 20, panY: 30 };
        const r = rotation * Math.PI / 180;
        const scale = fitScale(800, 400, 400, 400, rotation) * 2;
        const p = imagePoint(220 + 100 * scale * Math.cos(r), 230 + 100 * scale * Math.sin(r), 800, 400, 400, 400, view);
        expect(p.x).toBeCloseTo(.625);
        expect(p.y).toBeCloseTo(.5);
    }
    expect(regionBetween({ x: .9, y: .7 }, { x: .2, y: .1 })).toMatchObject({ kind: "region", x: .2, y: .1 });
    expect(regionBetween({ x: 0, y: 0 }, { x: 0, y: 1 })).toBeUndefined();
    expect(zoomImage(initialImageView, 100).zoom).toBe(16);
});
