// The Help tab (a view the shell contributes: `{ section: "view", view: "help" }`). Three pages
// and the search results: What's new (the front page after an update), Lessons (a rail of topics
// with Start here at the top, one lesson at a time, its demo and numbered steps in step) and
// Guides (a longer workflow in parts, with a trail that follows the reading). Plugins' help topics
// (`contributes.help`) are listed in the rail and open their own sheet. Approved design:
// docs/design/help-options.
import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { Button } from "@key/design-system";
import { Icon } from "../icons";
import { DemoFigure, demoCaptions, Demo, type DemoId, type DemoSeek } from "../demos/Demo";
import { helpTopics, openHelpTopic } from "../contributions/help";
import { useContributionPoint } from "../contributions/registry";
import { currentRelease, markDone, RELEASES, writeSeen, type Release } from "./guidance";
import { GUIDES, guide as guideById, LESSONS, lesson as lessonById, START_IDS, type Guide, type Lesson, type LessonGroup } from "./lessons";
import { showMe, startTour, useHelpTarget, useSeen, type HelpPage, type HelpTarget } from "./nav";
import "./help.css";

const GROUPS: LessonGroup[] = ["Collect", "Cite", "Read", "Find"];
const dateLabel = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
const firstSentence = (text: string) => (text.match(/^.*?[.?!](\s|$)/)?.[0] ?? text).trim();

export default function HelpView({ active }: { active: boolean }) {
  const asked = useHelpTarget();
  const [page, setPage] = useState<HelpPage>(asked?.page ?? "lessons");
  const [lessonId, setLessonId] = useState(asked?.lesson ?? START_IDS[0] ?? LESSONS[0].id);
  const [guideId, setGuideId] = useState<string | undefined>(asked?.guide);
  const [query, setQuery] = useState(asked?.query ?? "");
  const [back, setBack] = useState<HelpPage>("lessons");
  const go = (t: HelpTarget) => {
    setPage(t.page);
    if (t.lesson && lessonById(t.lesson)) setLessonId(t.lesson);
    setGuideId(t.page === "guides" ? t.guide : undefined);
    if (t.page !== "search") setQuery(t.query ?? "");
    else setQuery(t.query ?? query);
  };
  // Each new request (the Help menu, a card, the launcher) moves the open tab.
  useEffect(() => {
    if (asked) go(asked);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked?.at]);
  // What's new, once shown, is read.
  useEffect(() => {
    if (active && page === "new") writeSeen({ release: currentRelease.version });
  }, [active, page]);
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => scroller.current?.scrollTo({ top: 0 }), [page, lessonId, guideId]);
  const openLesson = (id: string) => go({ page: "lessons", lesson: id });
  const openGuide = (id?: string) => go({ page: "guides", guide: id });
  const search = (text: string) => {
    if (text && page !== "search") setBack(page);
    setQuery(text);
    setPage(text ? "search" : back);
  };
  const tabs: [HelpPage, string][] = [
    ["new", "What's new"],
    ["lessons", "Lessons"],
    ["guides", "Guides"],
  ];
  return (
    <section className="kx-help" aria-label="Help">
      <header className="kx-help-bar">
        <nav className="kx-help-pages" aria-label="Help pages">
          {tabs.map(([id, label]) => (
            <button key={id} type="button" aria-current={page === id ? "page" : undefined} onClick={() => go({ page: id })}>
              {label}
            </button>
          ))}
        </nav>
        <label className="kx-help-find">
          <Icon name="search" size={13} aria-hidden="true" />
          <input
            type="search"
            placeholder="Search help"
            aria-label="Search help"
            value={query}
            onChange={(e) => search(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && query && (e.preventDefault(), search(""))}
          />
        </label>
      </header>
      <div className="kx-help-body" ref={page === "lessons" ? undefined : scroller}>
        {page === "new" && <WhatsNew onLesson={openLesson} onGuide={openGuide} />}
        {page === "lessons" && <Lessons id={lessonId} onLesson={openLesson} onGuide={openGuide} scroller={scroller} />}
        {page === "guides" && (guideId && guideById(guideId) ? <Article guide={guideById(guideId)!} onGuide={openGuide} onLesson={openLesson} scroller={scroller} /> : <GuideList onGuide={openGuide} />)}
        {page === "search" && <Results query={query} onLesson={openLesson} onGuide={openGuide} />}
      </div>
    </section>
  );
}

/** Shortcuts worth knowing, in a line. */
function Keys({ keys }: { keys?: [string, string][] }) {
  if (!keys?.length) return null;
  return (
    <div className="kx-help-keys">
      {keys.map(([label, k]) => (
        <span key={label}>
          {label} <kbd>{k}</kbd>
        </span>
      ))}
    </div>
  );
}

/** A demo beside its numbered steps, in step: the demo lights its step, a click on a step plays from it. */
export function DemoSteps({ demo, onFinished, layout = "side" }: { demo: DemoId; onFinished?: () => void; layout?: "side" | "below" }) {
  const [step, setStep] = useState(0);
  const [seek, setSeek] = useState<DemoSeek>();
  const caps = demoCaptions(demo);
  return (
    <div className="kx-help-demo" data-layout={layout}>
      <DemoFigure
        id={demo}
        caption={false}
        seek={seek}
        onStep={(n) => {
          setStep(n);
          if (n === caps.length - 1) onFinished?.();
        }}
      />
      <ol className="kx-help-steps">
        {caps.map((c, i) => (
          <li key={i} data-on={i === step || undefined}>
            <button type="button" aria-current={i === step ? "step" : undefined} onClick={() => setSeek({ step: i, at: Date.now() })}>
              <i aria-hidden="true">{i + 1}</i>
              <span>{c}</span>
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Note({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <div className="kx-help-note">
      <Icon name="info" size={14} aria-hidden="true" />
      <p>
        {title && <b>{title} </b>}
        {children}
      </p>
    </div>
  );
}

// ── What's new ──────────────────────────────────────────────────────────────────────────────
const lessonForDemo = (demo?: string) => LESSONS.find((l) => l.demo === demo);

function WhatsNew({ onLesson, onGuide }: { onLesson: (id: string) => void; onGuide: (id?: string) => void }) {
  const [lead, ...rest] = currentRelease.items;
  const leadLesson = lessonForDemo(lead?.demo);
  return (
    <div className="kx-help-page kx-help-new">
      <div className="kx-help-head">
        <h1>What's new in Key</h1>
        <p>
          Version {currentRelease.version} · {dateLabel(currentRelease.date)}
        </p>
      </div>
      {lead && (
        <div className="kx-help-lead">
          {lead.demo ? <DemoFigure id={lead.demo} /> : <div />}
          <div>
            <h2>{lead.title}</h2>
            <p>{lead.body}</p>
            {leadLesson && (
              <div className="kx-help-actions">
                {leadLesson.place && (
                  <Button variant="primary" onClick={() => showMe(leadLesson.id)}>
                    Show me in my library
                  </Button>
                )}
                <Button variant="ghost" onClick={() => onLesson(leadLesson.id)}>
                  Open the lesson
                </Button>
              </div>
            )}
          </div>
        </div>
      )}
      {rest.length > 0 && (
        <>
          <h3 className="kx-help-sect">Also new</h3>
          <div className="kx-help-tiles">
            {rest.map((item) => {
              const l = lessonForDemo(item.demo);
              return (
                <button key={item.id} type="button" className="kx-help-tile" disabled={!l} onClick={() => l && onLesson(l.id)}>
                  {item.demo && <Demo id={item.demo} hover />}
                  <b>{item.title}</b>
                  <span>{item.body}</span>
                </button>
              );
            })}
          </div>
        </>
      )}
      {currentRelease.more?.length ? <SmallPrint release={currentRelease} /> : null}
      {RELEASES.slice(1).map((r) => (
        <section key={r.version} className="kx-help-older">
          <h3 className="kx-help-sect">
            Version {r.version} · {dateLabel(r.date)}
          </h3>
          <ul className="kx-help-small">
            {r.items.map((i) => (
              <li key={i.id}>
                <b>{i.title}</b>
                <span>{i.body}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <div className="kx-help-strip">
        <p>
          <b>New to Key?</b> The guide From reading to a cited chapter goes through the whole path once, in five short parts.
        </p>
        <Button onClick={() => onGuide("chapter")}>Read the guide</Button>
      </div>
    </div>
  );
}

function SmallPrint({ release }: { release: Release }) {
  return (
    <>
      <h3 className="kx-help-sect">Smaller changes</h3>
      <ul className="kx-help-small">
        {release.more!.map((m) => (
          <li key={m}>
            <span>{m}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

// ── Lessons ─────────────────────────────────────────────────────────────────────────────────
function Rail({ current, onLesson, onGuide }: { current?: string; onLesson: (id: string) => void; onGuide: (id?: string) => void }) {
  const done = useSeen().done ?? [];
  useContributionPoint(helpTopics);
  const topics = helpTopics.all();
  const row = (l: Lesson) => (
    <button key={l.id} type="button" className="kx-help-row" aria-current={l.id === current ? "page" : undefined} data-done={done.includes(l.id) || undefined} onClick={() => onLesson(l.id)}>
      <span className="kx-help-tick" aria-hidden="true">
        <Icon name="check" size={9} />
      </span>
      <span>{l.title}</span>
      {done.includes(l.id) && <span className="kx-help-sr">, done</span>}
    </button>
  );
  const start = START_IDS.map(lessonById).filter((l): l is Lesson => !!l);
  return (
    <nav className="kx-help-rail" aria-label="Lessons">
      <h6>
        Start here
        <small>
          {start.filter((l) => done.includes(l.id)).length} of {start.length}
        </small>
      </h6>
      {start.map(row)}
      {GROUPS.map((g) => {
        const more = LESSONS.filter((l) => l.group === g && !START_IDS.includes(l.id));
        return more.length ? (
          <div key={g}>
            <h6>{g}</h6>
            {more.map(row)}
          </div>
        ) : null;
      })}
      <h6>Guides</h6>
      {GUIDES.map((g) => (
        <button key={g.id} type="button" className="kx-help-row" onClick={() => onGuide(g.id)}>
          <span className="kx-help-tick" data-none aria-hidden="true" />
          <span>{g.title}</span>
        </button>
      ))}
      {topics.length > 0 && (
        <>
          <h6>Topics</h6>
          {topics.map((t) => (
            <button key={`${t.owner}:${t.data.id}`} type="button" className="kx-help-row" onClick={() => openHelpTopic(t.owner, t.data.id)}>
              <span className="kx-help-tick" data-none aria-hidden="true" />
              <span>{t.data.title}</span>
            </button>
          ))}
        </>
      )}
      <button type="button" className="kx-help-row kx-help-tour" onClick={startTour}>
        <span className="kx-help-tick" data-none aria-hidden="true" />
        <span>Take a tour of the library</span>
      </button>
    </nav>
  );
}

function Lessons({ id, onLesson, onGuide, scroller }: { id: string; onLesson: (id: string) => void; onGuide: (id?: string) => void; scroller: RefObject<HTMLDivElement | null> }) {
  const l = lessonById(id) ?? LESSONS[0];
  const i = LESSONS.indexOf(l);
  const order = [...START_IDS, ...LESSONS.map((x) => x.id).filter((x) => !START_IDS.includes(x))];
  const next = lessonById(order[(order.indexOf(l.id) + 1) % order.length]) ?? LESSONS[(i + 1) % LESSONS.length];
  return (
    <div className="kx-help-lessons">
      <Rail current={l.id} onLesson={onLesson} onGuide={onGuide} />
      <article className="kx-help-lesson" ref={scroller} aria-labelledby={`kx-help-l-${l.id}`}>
        <div className="kx-help-page">
          <div className="kx-help-head">
            <small>{START_IDS.includes(l.id) ? "Start here" : l.group}</small>
            <h1 id={`kx-help-l-${l.id}`}>{l.title}</h1>
            <p className="kx-help-lede">{l.summary}</p>
          </div>
          <DemoSteps key={l.id} demo={l.demo} onFinished={() => markDone(l.id)} />
          {l.note && <Note>{l.note}</Note>}
          <footer className="kx-help-foot">
            {l.place && (
              <Button
                variant="primary"
                onClick={() => {
                  markDone(l.id);
                  showMe(l.id);
                }}
              >
                Show me in my library
              </Button>
            )}
            <Keys keys={l.keys} />
            <span className="kx-help-sp" />
            <Button variant="ghost" onClick={() => onLesson(next.id)}>
              Next: {next.title}
              <Icon name="chevronRight" size={11} aria-hidden="true" />
            </Button>
          </footer>
        </div>
      </article>
    </div>
  );
}

// ── Guides ──────────────────────────────────────────────────────────────────────────────────
function GuideList({ onGuide }: { onGuide: (id?: string) => void }) {
  return (
    <div className="kx-help-page">
      <div className="kx-help-head">
        <h1>Guides</h1>
        <p className="kx-help-lede">A guide goes through a longer piece of work in parts. Each part shows the lesson it needs and says why it comes where it does.</p>
      </div>
      <div className="kx-help-guides">
        {GUIDES.map((g) => (
          <button key={g.id} type="button" className="kx-help-guide" onClick={() => onGuide(g.id)}>
            <b>{g.title}</b>
            <span>{g.lede}</span>
            <small>
              {g.parts.length} parts · About {g.minutes} minutes
            </small>
          </button>
        ))}
      </div>
    </div>
  );
}

function Article({ guide, onGuide, onLesson, scroller }: { guide: Guide; onGuide: (id?: string) => void; onLesson: (id: string) => void; scroller: RefObject<HTMLDivElement | null> }) {
  // The trail follows the reading: the part in view is current, the ones above it are behind you.
  const [at, setAt] = useState(-1);
  const parts = useRef<(HTMLElement | null)[]>([]);
  useEffect(() => {
    const box = scroller.current;
    if (!box) return;
    const update = () => {
      let on = -1;
      parts.current.forEach((el, i) => {
        if (el && el.getBoundingClientRect().top - box.getBoundingClientRect().top <= 160) on = i;
      });
      if (box.scrollTop + box.clientHeight >= box.scrollHeight - 4) on = guide.parts.length;
      setAt(on);
    };
    update();
    box.addEventListener("scroll", update, { passive: true });
    return () => box.removeEventListener("scroll", update);
  }, [guide.id, scroller]);
  const jump = (i: number) => parts.current[i]?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
  const other = GUIDES[(GUIDES.indexOf(guide) + 1) % GUIDES.length];
  return (
    <div className="kx-help-article">
      <div className="kx-help-trail">
        <Button variant="ghost" size="compact" onClick={() => onGuide(undefined)}>
          <Icon name="chevronLeft" size={11} aria-hidden="true" />
          All guides
        </Button>
        <ol aria-label="Parts">
          {guide.parts.map((p, i) => (
            <li key={p.short} data-on={i === Math.max(at, 0) && at < guide.parts.length ? "" : undefined} data-past={i < at || undefined}>
              <button type="button" title={p.title} onClick={() => jump(i)}>
                <span className="kx-help-n">{i < at ? <Icon name="check" size={9} aria-hidden="true" /> : i + 1}</span>
                {p.short}
              </button>
            </li>
          ))}
        </ol>
        <span className="kx-help-trail-end" />
      </div>
      <article className="kx-help-page kx-help-guide-body">
        <header className="kx-help-head">
          <h1>{guide.title}</h1>
          <p className="kx-help-lede">{guide.lede}</p>
          <p className="kx-help-meta">
            {guide.parts.length} parts · About {guide.minutes} minutes · Works with your own library
          </p>
          <div className="kx-help-ends">
            <h3>You will end up with</h3>
            <ul>
              {guide.ends.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          </div>
        </header>
        {guide.parts.map((p, i) => {
          const l = lessonById(p.lesson);
          return (
            <section key={p.short} className="kx-help-part" ref={(el) => void (parts.current[i] = el)} aria-labelledby={`kx-help-p-${i}`}>
              <h2 id={`kx-help-p-${i}`}>
                <span className="kx-help-n">{i + 1}</span>
                {p.title}
              </h2>
              {p.body.map((b) => (
                <p key={b} className="kx-help-prose">
                  {b}
                </p>
              ))}
              {l && <DemoSteps demo={l.demo} layout="below" onFinished={() => markDone(l.id)} />}
              {p.note && <Note title={p.note[0]}>{p.note[1]}</Note>}
              {l && (
                <div className="kx-help-actions">
                  {l.place ? (
                    <Button onClick={() => showMe(l.id)}>Try this part in my library</Button>
                  ) : (
                    <Button onClick={() => onLesson(l.id)}>Open the lesson</Button>
                  )}
                  <Keys keys={l.keys} />
                </div>
              )}
              <p className="kx-help-have">
                <Icon name="checkCircle" size={14} aria-hidden="true" />
                <span>
                  <b>You now have:</b> {p.have}
                </span>
              </p>
            </section>
          );
        })}
        <footer className="kx-help-end">
          <p>
            <b>Next guide: {other.title}</b>
            {other.parts.length} parts · About {other.minutes} minutes
          </p>
          <Button variant="primary" onClick={() => onGuide(other.id)}>
            Continue
          </Button>
        </footer>
      </article>
    </div>
  );
}

// ── Search ──────────────────────────────────────────────────────────────────────────────────
function Results({ query, onLesson, onGuide }: { query: string; onLesson: (id: string) => void; onGuide: (id?: string) => void }) {
  useContributionPoint(helpTopics);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const hit = (text: string) => words.every((w) => text.toLowerCase().includes(w));
  const lessons = useMemo(() => LESSONS.filter((l) => hit(`${l.title} ${l.summary} ${l.keywords ?? ""} ${l.group} ${demoCaptions(l.demo).join(" ")}`)), [query]); // eslint-disable-line react-hooks/exhaustive-deps
  const guides = GUIDES.filter((g) => hit(`${g.title} ${g.lede} ${g.parts.map((p) => `${p.title} ${p.body.join(" ")}`).join(" ")}`));
  const topics = helpTopics.all().filter((t) => hit(`${t.data.title} ${t.data.summary ?? ""} ${t.data.keywords ?? ""}`));
  const none = !lessons.length && !guides.length && !topics.length;
  return (
    <div className="kx-help-page kx-help-results" aria-live="polite">
      <div className="kx-help-head">
        <h1>Help for “{query}”</h1>
      </div>
      {none && (
        <p className="kx-help-empty">
          Nothing in Help matches “{query}”. Try fewer words, or press <kbd>⌘K</kbd> to search Key's commands.
        </p>
      )}
      {lessons.length > 0 && (
        <>
          <h3 className="kx-help-sect">Lessons</h3>
          <div className="kx-help-tiles">
            {lessons.map((l) => (
              <button key={l.id} type="button" className="kx-help-tile" onClick={() => onLesson(l.id)}>
                <Demo id={l.demo} hover />
                <b>{l.title}</b>
                <span>{firstSentence(l.summary)}</span>
              </button>
            ))}
          </div>
        </>
      )}
      {guides.length > 0 && (
        <>
          <h3 className="kx-help-sect">Guides</h3>
          <ul className="kx-help-list">
            {guides.map((g) => (
              <li key={g.id}>
                <button type="button" onClick={() => onGuide(g.id)}>
                  <b>{g.title}</b>
                  <span>{g.parts.length} parts</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {topics.length > 0 && (
        <>
          <h3 className="kx-help-sect">Topics</h3>
          <ul className="kx-help-list">
            {topics.map((t) => (
              <li key={`${t.owner}:${t.data.id}`}>
                <button type="button" onClick={() => openHelpTopic(t.owner, t.data.id)}>
                  <b>{t.data.title}</b>
                  <span>{t.data.summary}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
