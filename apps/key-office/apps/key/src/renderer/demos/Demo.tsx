// A mini-demo in React: the scene plays while it is on screen (or while its parent is hovered,
// with `hover`), shows its finished state otherwise, and reports its step for captions and step
// lists. `DemoFigure` adds the caption and the step dots.
import { useEffect, useRef, useState } from "react";
import { Player } from "./engine";
import { SCENES } from "./scenes";

export type DemoId = keyof typeof SCENES & string;
export const hasDemo = (id: unknown): id is DemoId => typeof id === "string" && Object.hasOwn(SCENES, id);
export const demoCaptions = (id: DemoId) => SCENES[id].caps;

/** `seek` plays from a step (a lesson's step list asks); a new `at` asks again. */
export type DemoSeek = { step: number; at: number };

export function Demo({ id, hover = false, onStep, className, seek }: { id: DemoId; hover?: boolean; onStep?: (n: number) => void; className?: string; seek?: DemoSeek }) {
  const host = useRef<HTMLDivElement>(null);
  const playing = useRef<Player | null>(null);
  const step = useRef(onStep);
  step.current = onStep;
  useEffect(() => {
    const el = host.current;
    if (!el || !SCENES[id]) return;
    const player = new Player(el, SCENES[id], (n) => step.current?.(n));
    playing.current = player;
    void player.poster();
    if (hover) {
      const target = (el.closest("button, [data-demo-hover]") as HTMLElement | null) ?? el;
      const go = () => void player.play(0);
      const end = () => void player.poster();
      target.addEventListener("mouseenter", go);
      target.addEventListener("mouseleave", end);
      target.addEventListener("focus", go);
      target.addEventListener("blur", end);
      return () => {
        player.stop();
        target.removeEventListener("mouseenter", go);
        target.removeEventListener("mouseleave", end);
        target.removeEventListener("focus", go);
        target.removeEventListener("blur", end);
      };
    }
    const seen = new IntersectionObserver(([e]) => void (e?.isIntersecting ? player.play(0) : player.poster()), { threshold: 0.35 });
    seen.observe(el);
    return () => {
      seen.disconnect();
      player.stop();
    };
  }, [id, hover]);
  useEffect(() => {
    if (seek) void playing.current?.play(seek.step);
  }, [seek?.at]); // eslint-disable-line react-hooks/exhaustive-deps
  return <div ref={host} className={`kx-demo ${className ?? ""}`} role="img" aria-label={`Animated demonstration: ${SCENES[id]?.caps.join(" ") ?? ""}`} />;
}

/** The demo with its caption ("2 of 4 …") and step dots. */
export function DemoFigure({ id, caption = true, dots = false, hover, onStep, seek }: { id: DemoId; caption?: boolean; dots?: boolean; hover?: boolean; onStep?: (n: number) => void; seek?: DemoSeek }) {
  const [n, setN] = useState(0);
  const caps = SCENES[id]?.caps ?? [];
  return (
    <figure className="kx-demo-fig">
      <Demo
        id={id}
        hover={hover}
        seek={seek}
        onStep={(i) => {
          setN(i);
          onStep?.(i);
        }}
      />
      {caption && caps[n] && (
        <figcaption>
          <i>
            {n + 1} of {caps.length}
          </i>
          <span>{caps[n]}</span>
        </figcaption>
      )}
      {dots && (
        <div className="kx-demo-dots" aria-hidden="true">
          {caps.map((_, i) => (
            <b key={i} data-on={i === n || undefined} />
          ))}
        </div>
      )}
    </figure>
  );
}
