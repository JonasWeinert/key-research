// org.key.media in the renderer (docs/architecture/plugin-packages.md): loaded by the shell from
// the packages' ui/index.tsx, never imported. Its one contribution is the
// `org.key.media.sources` seam: the source page draws its Reader for images and video (the
// viewer and player keys come with it, as surface commands), the library's add-by-address
// sheet its image and video wording, and search hits, links and notes open media sources at a time or region
// through it. Switched off, the seam goes at once: media sources open as plain sources with
// "Open with Media", and it all comes back when Media is switched on.
import { provideSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import type { MediaSources } from "./api";
import { MediaSourceReader } from "./MediaSourceReader";
import { focusMediaSource, openMediaSource } from "./media-open";

const OWNER = "org.key.media";

provideSeam<MediaSources>(OWNER, "org.key.media.sources", {
  Reader: MediaSourceReader,
  address: { label: "Add web or media…", title: "Add web or media", hint: "A web page, image or video address, including YouTube and Vimeo." },
  open: openMediaSource,
  focus: focusMediaSource,
});
