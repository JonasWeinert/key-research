// The `readCaptions` page capability: the caption or transcript tracks a video page offers, read
// in the page's own context (shipped code, run by the worker with scripting.executeScript). It
// finds the tracks, picks one and brings its raw text; Key parses it (Rust, captions.rs).
//
//   YouTube: the player response's caption tracks (`captionTracks`), fetched as json3 from
//     the page. When YouTube answers the timed-text request with nothing (it may ask for a
//     token only its own player has), the transcript panel's lines are read from the page,
//     opening the panel with the page's own button for a moment if it is closed.
//   Vimeo: the player config's text tracks (WebVTT), on vimeo.com and player.vimeo.com.
//   TED: the transcript data the talk page carries (__NEXT_DATA__).
//   Any page: <video> <track kind="captions|subtitles"> WebVTT files.
//
// A track is chosen by: a track written by a person in the reader's language, English or the
// video's own language; then a generated one in those; then any written one; then any.
(function (root) {
  const MAX_TEXT = 4 * 1024 * 1024;
  const lang = value => String(value ?? '').trim().toLowerCase();
  const base = value => lang(value).split(/[-_]/)[0];

  /** Tracks ranked best first. `track`: { language, auto }. `prefs`: { languages: [user…], original }. */
  function rankTracks(tracks, prefs = {}) {
    const wanted = [...(prefs.languages ?? []).map(base), 'en', base(prefs.original)].filter(Boolean);
    const order = [...new Set(wanted)];
    const place = t => { const i = order.indexOf(base(t.language)); return i < 0 ? order.length : i; };
    const exact = t => (prefs.languages ?? []).some(l => lang(l) === lang(t.language)) ? 0 : 1;
    const tier = t => (place(t) < order.length ? 0 : 2) + (t.auto ? 1 : 0);
    return [...tracks].map((t, i) => ({ t, i })).sort((a, b) => tier(a.t) - tier(b.t) || place(a.t) - place(b.t) || exact(a.t) - exact(b.t) || a.i - b.i).map(x => x.t);
  }

  const youtubeId = url => { try { const u = new URL(url); if (/(^|\.)youtube\.com$/.test(u.hostname)) return u.searchParams.get('v') || (/^\/(shorts|live|embed)\/([\w-]{6,})/.exec(u.pathname)?.[2] ?? ''); if (u.hostname === 'youtu.be') return u.pathname.slice(1); } catch {} return ''; };
  const vimeoId = url => { try { const u = new URL(url); if (u.hostname === 'vimeo.com' || u.hostname === 'www.vimeo.com') return /^\/(?:.*\/)?(\d{5,})(?:\/|$)/.exec(u.pathname)?.[1] ?? ''; if (u.hostname === 'player.vimeo.com') return /^\/video\/(\d+)/.exec(u.pathname)?.[1] ?? ''; } catch {} return ''; };
  /** Which kind of video page this is, from its address alone. */
  function provider(url) {
    if (youtubeId(url)) return 'youtube';
    if (vimeoId(url)) return 'vimeo';
    try { const u = new URL(url); if (/(^|\.)ted\.com$/.test(u.hostname) && u.pathname.startsWith('/talks/')) return 'ted'; } catch {}
    return 'html5';
  }

  /** YouTube's caption tracks from a player response, as the ranking reads them. */
  function youtubeTracks(response) {
    const list = response?.captions?.playerCaptionsTracklistRenderer;
    const tracks = (list?.captionTracks ?? []).filter(t => typeof t?.baseUrl === 'string').map(t => ({
      language: t.languageCode ?? '', label: t.name?.simpleText ?? t.name?.runs?.map(r => r.text).join('') ?? t.languageCode ?? '',
      auto: t.kind === 'asr' || String(t.vssId ?? '').startsWith('a.'), url: t.baseUrl,
    }));
    // The video's own language: its generated track's, else the default track's.
    const original = tracks.find(t => t.auto)?.language ?? tracks[list?.audioTracks?.[0]?.defaultCaptionTrackIndex ?? -1]?.language ?? '';
    return { tracks, original };
  }

  /** The player response for the video in the address (the inline one goes stale on in-page navigation). */
  function playerResponse(doc, id) {
    const win = doc.defaultView ?? root;
    const fromPlayer = (() => { try { return doc.querySelector('#movie_player')?.getPlayerResponse?.(); } catch { return undefined; } })();
    for (const candidate of [fromPlayer, win.ytInitialPlayerResponse]) if (candidate?.videoDetails?.videoId === id || (candidate && !candidate.videoDetails && candidate.captions)) return candidate;
    for (const script of doc.querySelectorAll('script:not([src])')) {
      const text = script.textContent ?? '', at = text.indexOf('ytInitialPlayerResponse');
      if (at < 0) continue;
      const start = text.indexOf('{', at);
      const parsed = balancedJson(text, start);
      if (parsed && (!parsed.videoDetails || parsed.videoDetails.videoId === id)) return parsed;
    }
    return undefined;
  }
  /** The JSON object starting at `start` in a script's text. */
  function balancedJson(text, start) {
    if (start < 0) return undefined;
    let depth = 0, quote = '', escaped = false;
    for (let i = start; i < text.length && i - start < 8 * 1024 * 1024; i++) {
      const c = text[i];
      if (quote) { if (escaped) escaped = false; else if (c === '\\') escaped = true; else if (c === quote) quote = ''; continue; }
      if (c === '"' || c === "'") quote = c;
      else if (c === '{') depth++;
      else if (c === '}' && --depth === 0) { try { return JSON.parse(text.slice(start, i + 1)); } catch { return undefined; } }
    }
    return undefined;
  }

  /** The newest caption request the page's player made for this video, if any. */
  function playerRequest(doc, id) {
    const win = doc.defaultView ?? root;
    const entries = win.performance?.getEntriesByType?.('resource') ?? [];
    for (const entry of [...entries].reverse()) {
      try { const u = new URL(entry.name); if (u.hostname.endsWith('youtube.com') && u.pathname === '/api/timedtext' && u.searchParams.get('v') === id) return u; } catch {}
    }
    return undefined;
  }
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const SEGMENTS = 'transcript-segment-view-model, ytd-transcript-segment-renderer';
  /** The lines the transcript panel shows: [{ start: "0:04", text }]. */
  function panelSegments(doc) {
    return [...doc.querySelectorAll(SEGMENTS)].map(segment => {
      const time = segment.querySelector('.ytwTranscriptSegmentViewModelTimestamp, .segment-timestamp')?.textContent?.trim() ?? '';
      const text = segment.querySelector('.ytAttributedStringHost, .segment-text, yt-formatted-string.segment-text')?.textContent ?? '';
      return { start: time, text: text.replace(/\s+/g, ' ').trim() };
    }).filter(s => /^\d+(:\d{1,2}){0,2}$/.test(s.start) && s.text);
  }
  /** The panel's own language label ("English (auto-generated)"), when it shows one. */
  function panelLabel(doc) {
    const footer = doc.querySelector('ytd-transcript-footer-renderer, [target-id*="transcript"] #footer');
    return footer?.textContent?.replace(/\s+/g, ' ').trim().slice(0, 200) ?? '';
  }
  async function transcriptPanel(doc, timeoutMs) {
    let segments = panelSegments(doc), opened = false;
    if (!segments.length) {
      const button = [...doc.querySelectorAll('ytd-video-description-transcript-section-renderer button, #description button, ytd-engagement-panel-title-header-renderer button, button')]
        .find(b => /show transcript|transcript anzeigen|afficher la transcription|mostrar transcripción/i.test(`${b.getAttribute('aria-label') ?? ''} ${b.textContent ?? ''}`));
      if (!button) return { segments: [] };
      button.click(); opened = true;
      for (let waited = 0; waited < timeoutMs && !(segments = panelSegments(doc)).length; waited += 200) await wait(200);
    }
    const label = panelLabel(doc);
    if (opened) {
      // Put the page back as it was: the panel closes again with its own close button.
      const panel = doc.querySelector('ytd-engagement-panel-section-list-renderer[target-id*="transcript"]');
      const close = panel?.querySelector('#visibility-button button, button[aria-label="Close transcript"], button[aria-label*="Close"]');
      if (close) close.click(); else panel?.setAttribute('visibility', 'ENGAGEMENT_PANEL_VISIBILITY_HIDDEN');
    }
    return { segments, label };
  }

  async function fetchText(url, init) {
    const response = await fetch(url, init);
    if (!response.ok) throw Error(`The caption file answered ${response.status}`);
    const text = await response.text();
    if (text.length > MAX_TEXT) throw Error('The captions are larger than 4 MB');
    return text;
  }

  async function youtube(doc, url, prefs) {
    const id = youtubeId(url);
    const response = playerResponse(doc, id);
    const { tracks, original } = youtubeTracks(response);
    const ranked = rankTracks(tracks, { ...prefs, original });
    const pick = ranked[0];
    const describe = t => ({ language: t.language, label: t.label, autoGenerated: t.auto });
    if (pick) {
      try {
        const address = new URL(pick.url, doc.location.href); address.searchParams.set('fmt', 'json3');
        if (address.hostname.endsWith('youtube.com')) {
          const text = await fetchText(address.href, { credentials: 'same-origin' });
          if (text.trim()) return { provider: 'youtube', payload: { text, format: 'youtube-json3', via: 'track', ...describe(pick) }, tracks: tracks.length };
        }
      } catch { /* the player's own request, then the transcript panel */ }
      // The player's own caption request (made when captions were on), which carries the token
      // YouTube may ask for: asked again for json3 in the chosen track's language.
      const own = playerRequest(doc, id);
      if (own) {
        try {
          own.searchParams.set('fmt', 'json3'); own.searchParams.set('lang', pick.language); own.searchParams.delete('tlang');
          if (pick.auto) own.searchParams.set('kind', 'asr'); else own.searchParams.delete('kind');
          const text = await fetchText(own.href, { credentials: 'same-origin' });
          if (text.trim()) return { provider: 'youtube', payload: { text, format: 'youtube-json3', via: 'track', ...describe(pick) }, tracks: tracks.length };
        } catch { /* the transcript panel below */ }
      }
    }
    const panel = await transcriptPanel(doc, prefs.panelTimeoutMs ?? 6000);
    if (panel.segments.length) {
      const label = panel.label || pick?.label || '';
      const auto = /auto-generated|automatisch|générés automatiquement|generados automáticamente/i.test(label) || (!panel.label && !!pick?.auto);
      const language = (pick && (!panel.label || base(panel.label) === '' || panel.label.toLowerCase().startsWith(pick.label.toLowerCase().split(' (')[0])) ? pick.language : '') || '';
      return { provider: 'youtube', payload: { text: JSON.stringify(panel.segments), format: 'segments', via: 'panel', language, label, autoGenerated: auto }, tracks: tracks.length };
    }
    if (!tracks.length) return { provider: 'youtube', none: true };
    return { provider: 'youtube', error: 'YouTube did not hand over this video’s captions. Turn on captions (CC) in the player, or open the transcript, then retry.' };
  }

  async function vimeo(doc, url, prefs) {
    const id = vimeoId(url);
    const win = doc.defaultView ?? root;
    let config = win.playerConfig ?? win.vimeo?.clip_page_config?.player?.config;
    if (!config?.request?.text_tracks) {
      try { config = JSON.parse(await fetchText(`https://player.vimeo.com/video/${id}/config`, { credentials: 'omit' })); } catch { config = undefined; }
    }
    const tracks = (config?.request?.text_tracks ?? []).filter(t => typeof t?.url === 'string' && ['captions', 'subtitles'].includes(t.kind ?? 'subtitles')).map(t => ({
      language: t.lang ?? '', label: t.label ?? t.lang ?? '', auto: /auto|ai_generated|machine/i.test(`${t.provenance ?? ''} ${t.kind ?? ''}`), url: new URL(t.url, 'https://vimeo.com').href,
    }));
    if (!tracks.length) return { provider: 'vimeo', none: !!config };
    const pick = rankTracks(tracks, prefs)[0];
    return { provider: 'vimeo', track: { url: pick.url, format: 'webvtt', via: 'track', language: pick.language, label: pick.label, autoGenerated: pick.auto }, tracks: tracks.length };
  }

  function ted(doc) {
    const raw = doc.querySelector('script#__NEXT_DATA__')?.textContent ?? '';
    let data; try { data = JSON.parse(raw); } catch { return { provider: 'ted', none: true }; }
    const transcript = data?.props?.pageProps?.transcriptData;
    const paragraphs = transcript?.translation?.paragraphs;
    if (!Array.isArray(paragraphs) || !paragraphs.length) return { provider: 'ted', none: true };
    const language = transcript.translation.language?.internalLanguageCode ?? '';
    const label = transcript.translation.language?.englishName ?? language;
    return { provider: 'ted', payload: { text: JSON.stringify({ paragraphs }), format: 'ted', via: 'panel', language, label, autoGenerated: false } };
  }

  function html5(doc, prefs) {
    const tracks = [...doc.querySelectorAll('video track[src]')].filter(t => ['captions', 'subtitles'].includes((t.getAttribute('kind') || 'subtitles').toLowerCase())).map(t => ({
      language: t.getAttribute('srclang') ?? '', label: t.getAttribute('label') ?? t.getAttribute('srclang') ?? '', auto: false, url: t.src,
    })).filter(t => /^https?:\/\//.test(t.url));
    if (!tracks.length) return { provider: 'html5', none: true };
    const pick = rankTracks(tracks, prefs)[0];
    return { provider: 'html5', track: { url: pick.url, format: /\.srt(\?|$)/i.test(pick.url) ? 'srt' : 'webvtt', via: 'track', language: pick.language, label: pick.label, autoGenerated: false }, tracks: tracks.length };
  }

  /**
   * Reads the page's captions. Answers { provider, payload: {text, format, via, language,
   * label, autoGenerated} } when it brought them, { provider, track: {url, …} } when the worker
   * is to fetch a caption file, { provider, none: true } when the video has none, or
   * { provider, error }.
   */
  async function keyReadCaptions(doc, prefs = {}) {
    const url = doc.location.href, kind = provider(url);
    try {
      const found = kind === 'youtube' ? await youtube(doc, url, prefs) : kind === 'vimeo' ? await vimeo(doc, url, prefs) : kind === 'ted' ? ted(doc) : html5(doc, prefs);
      if (found.payload && found.payload.text.length > MAX_TEXT) return { provider: kind, error: 'The captions are larger than 4 MB' };
      // A video on another page that carries a TED or Vimeo player is still read by its tracks.
      if (found.none && kind !== 'html5') { const plain = html5(doc, prefs); if (!plain.none) return plain; }
      return found;
    } catch (error) { return { provider: kind, error: String(error?.message ?? error).slice(0, 300) }; }
  }

  root.keyReadCaptions = keyReadCaptions;
  const api = { playerRequest, rankTracks, youtubeTracks, youtubeId, vimeoId, provider, panelSegments, balancedJson, keyReadCaptions };
  root.KeyCaptions = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
