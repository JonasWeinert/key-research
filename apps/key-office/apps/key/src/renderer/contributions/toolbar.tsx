// Toolbar buttons are `toolbar/view` menu contributions (contributions/menus.ts): a group per
// toolbar, a when-condition each, and how the button shows (its label, its icon, or both).
// ContributedToolbar draws a toolbar's buttons; their hover text carries the effective shortcut.
import type { MenuItem } from "@key/plugin-api";
import { Icon, type IconName } from "../icons";
import { contributedMenu, contributeMenu, entryBinding, entryLabel, type MenuBinding } from "./menus";
import { useContributionPoint, type PluginId } from "./registry";
import { menus } from "./menus";
import { withShortcut } from "./shortcuts";
import type { WhenContext } from "./when";

export interface ToolbarBinding<C> extends MenuBinding<C> {
  /** The label, the icon, or both (icon first). */
  show: "label" | "icon" | "both";
  /** Accessible name of an icon-only button. */
  ariaLabel?: string;
}

/** Adds a toolbar button owned by `owner` to the toolbar `group`. */
export function contributeToolbarButton<C>(owner: PluginId, item: Omit<MenuItem, "menu">, binding: ToolbarBinding<C>) {
  return contributeMenu<C>(owner, { ...item, menu: "toolbar/view" }, binding);
}

/** One toolbar's contributed buttons, for the context it is shown in. */
export function ContributedToolbar<C>({ group, when, cx }: { group: string; when: WhenContext; cx: C }) {
  useContributionPoint(menus);
  return (
    <>
      {contributedMenu("toolbar/view", when, { groups: [group] }).map((entry) => {
        const binding = entryBinding<C>(entry) as ToolbarBinding<C>;
        const label = entryLabel(entry, cx);
        const icon = binding.show !== "label" && entry.data.icon ? <Icon name={entry.data.icon as IconName} size={12} /> : null;
        const text = binding.show === "icon" ? null : icon ? ` ${label}` : label;
        const command = binding.shortcut && "command" in binding.shortcut ? binding.shortcut.command : entry.data.action;
        return (
          <button key={entry.data.action} title={binding.hint ? withShortcut(binding.hint, command) : undefined} aria-label={binding.ariaLabel} onClick={() => void binding.run(cx)}>
            {icon}
            {text}
          </button>
        );
      })}
    </>
  );
}
