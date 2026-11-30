// Site icons wherever Key shows a source, its journal or its publisher. Icons live in the
// app's shared, content-addressed store (key-favicons) and load lazily through
// `key-media://icons/`; their files never change, so the browser caches them for good.
// A missing or broken icon falls back to the source's type icon. Dark-on-transparent and
// light-on-transparent icons sit on a quiet tile in the theme where they would vanish.
import { useState, type ReactNode } from "react";
import { Icon, type IconName } from "./icons";
import "./source-icon.css";

/** A stored icon, as the library rows carry it (`siteIcon`, `containerIcon`, `publisherIcon`). */
export interface IconRef {
  hash: string;
  /** "dark" or "light" marks on transparency; "plain" reads on either background. */
  tone?: string;
}
type WithIcons = { kind?: string; siteIcon?: IconRef | null; containerIcon?: IconRef | null; publisherIcon?: IconRef | null };

const HASH = /^[0-9a-f]{64}$/;
/** Icons that failed to load this session: they are not requested again. */
const failed = new Set<string>();

const valid = (icon?: IconRef | null): icon is IconRef => !!icon && HASH.test(icon.hash) && !failed.has(icon.hash);

/** The store URL: the 64 px file up to 32 px at 2x, else the 128 px one. The tone rides in
 * the fragment, so surfaces that only take a URL (tabs) can still tile it. */
export function iconUrl(icon: IconRef, size = 16, scale = typeof window === "undefined" ? 2 : window.devicePixelRatio || 1): string {
  const small = size * scale <= 64;
  return `key-media://icons/${icon.hash}${small ? "-64" : ""}.png${icon.tone && icon.tone !== "plain" ? `#${icon.tone}` : ""}`;
}

/** One site icon, or `fallback` when there is none or it fails to load. */
export function SiteIcon({ icon, size = 16, fallback = null, className, label }: { icon?: IconRef | null; size?: number; fallback?: ReactNode; className?: string; label?: string }) {
  const [broken, setBroken] = useState(false);
  if (!valid(icon) || broken) return <>{fallback}</>;
  return (
    <img
      className={["kx-site-icon", className].filter(Boolean).join(" ")}
      src={iconUrl(icon, size)}
      width={size}
      height={size}
      alt={label ?? ""}
      aria-hidden={label ? undefined : true}
      loading="lazy"
      decoding="async"
      draggable={false}
      data-tone={icon.tone ?? "plain"}
      onError={() => {
        failed.add(icon.hash);
        setBroken(true);
      }}
    />
  );
}

/**
 * A source's icon in its type badge: the site's icon when it has one, its type icon
 * otherwise. `className` keeps each view's badge (`kx-row-kind`, `kx-source-item-kind`…).
 */
export function SourceIcon({ source, size = 15, className = "kx-row-kind", typeIcon, typeIconName }: { source: WithIcons; size?: number; className?: string; typeIcon?: ReactNode; typeIconName?: IconName }) {
  const fallback = typeIcon ?? <Icon name={typeIconName ?? "doc"} size={size} />;
  return (
    <span className={className} data-kind={source.kind} data-site-icon={valid(source.siteIcon) || undefined}>
      <SiteIcon icon={source.siteIcon} size={size} fallback={fallback} />
    </span>
  );
}

/** The journal's (or, for `publisher`, the publisher's) icon, each falling back to the other. */
export function venueIcon(source: WithIcons, role: "container" | "publisher" = "container"): IconRef | undefined {
  const [first, second] = role === "container" ? [source.containerIcon, source.publisherIcon] : [source.publisherIcon, source.containerIcon];
  return (valid(first) && first) || (valid(second) && second) || undefined;
}

/** The icon beside a journal or publisher name; nothing when none is known. */
export function ContainerIcon({ source, role = "container", size = 14 }: { source: WithIcons; role?: "container" | "publisher"; size?: number }) {
  const icon = venueIcon(source, role);
  return icon ? <SiteIcon icon={icon} size={size} className="kx-venue-icon" /> : null;
}

/** The library table's journal cell: the journal's icon, then its name. */
export function ContainerCell({ source, text }: { source: WithIcons; text: string }) {
  if (!text) return null;
  return (
    <span className="kx-venue-cell">
      <ContainerIcon source={source} size={14} />
      <span>{text}</span>
    </span>
  );
}
