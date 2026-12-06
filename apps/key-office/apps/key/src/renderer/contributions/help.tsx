// The `help` contribution point (key-plugin-api `HelpTopic`): a plugin declares help topics in
// its manifest (`contributes.help`), and the shell lists each by its title in the command
// palette ("Help: …") and in the app's Help menu (main builds it from the window's commands in
// the Help category). Choosing one opens a sheet with its summary, the explanation the plugin
// contributes (first party, `explain`, from help-content.ts's registry) and its links. A plugin
// that is off takes its topics with it. The explanations themselves are the packages' own
// (`contributeHelp` in their ui/help.ts); the shell only draws them.
import { useEffect, useState } from "react";
import { Button } from "@key/design-system";
import type { HelpTopic } from "@key/plugin-api";
import { GlobalDrawer } from "../GlobalDrawer";
import { SheetFooter, SheetHeader } from "../sheet";
import { Icon } from "../icons";
import { helpEntry, type ExplainEntry } from "../help-content";
import { openHelpLink } from "../explain";
import { ContributionPoint, type Contributed, type PluginId } from "./registry";
import { contributeMenu, type PaletteContext } from "./menus";
import { contributeHost } from "./hosts";
import { pluginManifests, type PluginManifest } from "./plugin-manifests";
import "./help.css";

export type HelpTopicData = HelpTopic & { order: number };
export const helpTopics = new ContributionPoint<HelpTopicData>("help", (d) => d.id, (d) => d.order);

/** A topic's command id (palette row and Help menu item): `help.<plugin>.<topic>`. */
export const helpCommandId = (owner: PluginId, id: string) => `help.${owner}.${id}`;
/** Commands that open a help topic belong in the Help menu. */
export const isHelpCommand = (id: string) => id.startsWith("help.");

const EVENT = "key:open-help-topic";
export function openHelpTopic(owner: PluginId, id: string) {
  window.dispatchEvent(new CustomEvent(EVENT, { detail: { owner, id } }));
}

/** Adds a plugin's topics (as declared in its manifest), each with its palette row; returns
 *  the function that takes them away. */
export function contributeHelpTopics(owner: PluginId, topics: readonly HelpTopic[]): () => void {
  const off = topics.flatMap((topic, i) => [
    helpTopics.contribute(owner, { ...topic, order: topic.order ?? i }, undefined),
    contributeMenu<PaletteContext>(owner, { menu: "palette", action: helpCommandId(owner, topic.id), title: `Help: ${topic.title}`, icon: "help", order: 900 + (topic.order ?? i) }, {
      keywords: `help ${topic.keywords ?? ""}`.trim(),
      shortcut: false,
      run: () => openHelpTopic(owner, topic.id),
    }),
  ]);
  return () => off.forEach((dispose) => dispose());
}

/** Every first-party manifest's topics (the packages' and plugins/first-party's). */
export function contributeManifestHelp(manifests: readonly PluginManifest[] = pluginManifests): () => void {
  const off = manifests.filter((m) => m.contributes?.help?.length).map((m) => contributeHelpTopics(m.id, m.contributes!.help!));
  return () => off.forEach((dispose) => dispose());
}

function TopicSheet({ topic, onClose }: { topic: Contributed<HelpTopicData, undefined>; onClose: () => void }) {
  const t = topic.data;
  const plugin = pluginManifests.find((m) => m.id === topic.owner)?.name;
  const entry = t.explain ? (helpEntry(t.explain) as ExplainEntry | undefined) : undefined;
  const explained = entry?.kind === "explain" ? entry : undefined;
  // The topic's links, then the explanation's, each once.
  const links = [...(t.links ?? []), ...(explained?.links ?? [])].filter((l, i, all) => all.findIndex((x) => x.url === l.url) === i);
  return (
    <GlobalDrawer presentation="sheet" label={t.title} onClose={onClose}>
      <div className="key-property-editor kx-help-topic" role="dialog" aria-label={t.title}>
        <SheetHeader title={t.title} subtitle={plugin} onClose={onClose} />
        <div className="key-property-body">
          <p className="kx-help-topic-summary">{t.summary}</p>
          {explained && (
            <section className="kx-help-topic-explain" aria-label={explained.title}>
              {explained.title !== t.title && <h3>{explained.title}</h3>}
              {explained.body.map((p, i) => <p key={i}>{p}</p>)}
              {explained.steps && (
                <>
                  <h4>How to</h4>
                  <ol>{explained.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
                </>
              )}
              {explained.privacy && <p className="kx-help-topic-privacy"><Icon name="lock" size={11} aria-hidden="true" />{explained.privacy}</p>}
            </section>
          )}
          {links.length > 0 && (
            <section className="kx-help-topic-links" aria-label="Read more">
              <h4>Read more</h4>
              <ul>{links.map((l) => (
                <li key={l.url}>
                  <button type="button" className="kx-help-topic-link" onClick={() => openHelpLink(l.url)}>
                    <span>{l.label}</span>
                    <small>{new URL(l.url).host.replace(/^www\./, "")}</small>
                    <Icon name="external" size={11} aria-hidden="true" />
                  </button>
                </li>
              ))}</ul>
            </section>
          )}
        </div>
        <SheetFooter><Button type="button" variant="primary" autoFocus onClick={onClose}>Done</Button></SheetFooter>
      </div>
    </GlobalDrawer>
  );
}

/** Mounted once by the shell: shows the topic asked for. */
export function HelpTopicHost() {
  const [open, setOpen] = useState<{ owner: string; id: string }>();
  useEffect(() => {
    const listener = (e: Event) => setOpen((e as CustomEvent<{ owner: string; id: string }>).detail);
    window.addEventListener(EVENT, listener);
    return () => window.removeEventListener(EVENT, listener);
  }, []);
  // A link opened from the sheet goes to Key's browser: the sheet makes way.
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(undefined);
    window.addEventListener("key:help-navigated", close);
    return () => window.removeEventListener("key:help-navigated", close);
  }, [open]);
  const topic = open && helpTopics.all().find((t) => t.owner === open.owner && t.data.id === open.id);
  if (!topic) return null;
  return <TopicSheet topic={topic} onClose={() => setOpen(undefined)} />;
}

// The shell's: every manifest's topics, and the sheet's host.
contributeManifestHelp();
contributeHost("org.key.shell", { id: "help-topics", slot: "app.end", order: 90 }, { render: () => <HelpTopicHost /> });
