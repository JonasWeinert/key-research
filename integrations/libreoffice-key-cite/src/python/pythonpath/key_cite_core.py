"""Key Cite's logic without LibreOffice: finding Key's local API, pairing with it as an add-in,
searching the library, and a citation in the document's format, which Key builds
(office.citation.field): Key's, one link per work (the default), or Zotero's reference mark, so
Zotero and Key both read it. EndNote reads its citations from Word documents only. Reading the
document's citations back, and so its format, is Key's too (office.citation.read). key_cite.py adds
LibreOffice; test/test_core.py runs this module with plain Python."""

import json
import os
import random
import urllib.error
import urllib.request

ADDIN_NAME = "Key Cite for LibreOffice"


class KeyCiteError(Exception):
    def __init__(self, code, message, status=None):
        super().__init__(message)
        self.code = code
        self.status = status


def key_user_data(env=None, home=None):
    """Key's user data folder: KEY_USER_DATA (as Key reads it) or Electron's default."""
    env = os.environ if env is None else env
    if env.get("KEY_USER_DATA"):
        return env["KEY_USER_DATA"]
    return os.path.join(home or os.path.expanduser("~"), "Library", "Application Support", "Key")


def api_origin(env=None, home=None):
    """Key's local API address from the connection file Key writes while the API listens."""
    env = os.environ if env is None else env
    if env.get("KEY_API_URL"):
        return env["KEY_API_URL"].rstrip("/")
    path = os.path.join(key_user_data(env, home), "plugins", "org.key.api", "connection.json")
    try:
        with open(path, encoding="utf-8") as f:
            port = int(json.load(f)["port"])
    except (OSError, ValueError, KeyError, TypeError):
        raise KeyCiteError("not_running", "Key's local API is not on. Open Key and turn it on in Settings › Local API.")
    return "http://127.0.0.1:%d" % port


def token_file(env=None, home=None):
    """Where this add-in keeps its token (its own file, readable only by the user)."""
    return os.path.join(key_user_data(env, home), "addins", "libreoffice-key-cite.json")


def load_token(path):
    try:
        with open(path, encoding="utf-8") as f:
            saved = json.load(f)
        return saved if saved.get("token") and saved.get("workspaceId") else None
    except (OSError, ValueError, AttributeError):
        return None


def save_token(path, token, workspace_id):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    temp = path + ".tmp"
    fd = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump({"token": token, "workspaceId": workspace_id}, f)
    os.replace(temp, path)


def forget_token(path):
    try:
        os.remove(path)
    except OSError:
        pass


def pair_code(rand=None):
    """A six-digit code the person compares with the one Key shows."""
    n = int((rand or random.random)() * 1_000_000)
    s = "%06d" % n
    return "%s-%s" % (s[:3], s[3:])


def http_json(url, body=None, token=None, timeout=30, opener=None):
    """POSTs JSON (GETs without a body) and answers the reply's JSON, or raises KeyCiteError."""
    data = None if body is None else json.dumps(body).encode("utf-8")
    request = urllib.request.Request(url, data=data, method="GET" if body is None else "POST")
    if body is not None:
        request.add_header("Content-Type", "application/json")
    if token:
        request.add_header("Authorization", "Bearer " + token)
    try:
        with (opener or urllib.request.urlopen)(request, timeout=timeout) as response:
            value = json.loads(response.read().decode("utf-8") or "null")
            status = response.status
    except urllib.error.HTTPError as e:
        status = e.code
        try:
            value = json.loads(e.read().decode("utf-8") or "null")
        except ValueError:
            value = None
    except (urllib.error.URLError, OSError) as e:
        raise KeyCiteError("not_running", "Key did not answer (%s). Is Key open?" % getattr(e, "reason", e))
    if status < 400 and not (isinstance(value, dict) and value.get("ok") is False):
        return value
    error = (value or {}).get("error") or {} if isinstance(value, dict) else {}
    raise KeyCiteError(error.get("code") or "http_%d" % status, error.get("message") or "Key answered %d" % status, status)


def pair(origin, code, post=http_json):
    """Asks the person at Key to allow this add-in (waits for the answer): (token, workspaceId)."""
    answer = post(origin + "/v1/pair", {"name": ADDIN_NAME, "code": code, "addin": True}, None, 600)
    return answer["token"], answer["workspaceId"]


class Client:
    """Key's actions with a paired token in one workspace."""

    def __init__(self, origin, token, workspace_id, post=http_json):
        self.origin, self.token, self.workspace_id, self.post = origin, token, workspace_id, post

    def run(self, action, params, timeout=60):
        url = "%s/v1/actions/%s?workspaceId=%s" % (self.origin, urllib.request.quote(action, safe=""), urllib.request.quote(self.workspace_id, safe=""))
        reply = self.post(url, params, self.token, timeout)
        return reply.get("result") if isinstance(reply, dict) and "result" in reply else reply


def describe(source):
    """A work's line in the results: "Doe, Roe · 2020 · Sleep and memory"."""
    s = source or {}
    names = [c.get("family") or c.get("literal") or c.get("name") or "" for c in s.get("creators") or []]
    names = [n for n in names if n]
    who = "%s et al." % names[0] if len(names) > 2 else ", ".join(names)
    return " · ".join(p for p in [who, str(s["year"]) if s.get("year") else "", s.get("title") or ""] if p)


def search(key, text, limit=20):
    found = key.run("library.source.search", {"workspaceId": key.workspace_id, "text": text, "limit": limit})
    return [{"id": h["sourceId"], "label": describe(h.get("source") or {"title": h.get("title")})} for h in (found or {}).get("hits") or []]


# The formats a LibreOffice document's citations can take, and why EndNote is not one of them.
FORMATS = ("key", "zotero")
FORMAT_NAMES = {"key": "Key", "zotero": "Zotero"}
ENDNOTE_NOTE = "EndNote reads its citations from Word documents only."


# What a picked work carries into its citation (Key's CiteItem, as office.citation.field takes it).
ITEM_KEYS = ("locator", "label", "prefix", "suffix", "suppressAuthor", "authorOnly", "narrative")
# The person picks in Key's finder: Key Cite waits as long as the finder stays open.
PICK_TIMEOUT = 1800


def pick(key, cited=()):
    """Key's citation finder, opened in Key over LibreOffice (office.citation.pick), as Key Cite
    for Word opens it: several works, each with its page and its prefix and suffix. Answers the
    picked works ([{id, locator?, …}]), or [] when the person closed it."""
    params = {"workspaceId": key.workspace_id, "mode": "insert"}
    if cited:
        params["cited"] = [{"id": i} for i in cited]
    reply = key.run("office.citation.pick", params, PICK_TIMEOUT) or {}
    return [i for i in (reply.get("items") or []) if isinstance(i, dict) and i.get("id")]


def edit(key, initial, cited=()):
    """Key's finder opened on a citation already in the document (`initial`, its works in order
    with their options), to edit it. Answers the works in order, [] when the person removed the
    citation, or None when they closed the finder."""
    params = {"workspaceId": key.workspace_id, "mode": "edit", "initial": [_item(i) for i in initial]}
    if cited:
        params["cited"] = [{"id": i} for i in cited]
    items = (key.run("office.citation.pick", params, PICK_TIMEOUT) or {}).get("items")
    if items is None:
        return None
    return [i for i in items if isinstance(i, dict) and i.get("id")]


def mark_works(name):
    """The works a Zotero reference mark carries, in order: each citation item's CSL-JSON
    (`itemData`) with the Zotero items it is (`uris`). [] for a mark that is not Zotero's."""
    start, end = name.find("{"), name.rfind("}")
    try:
        data = json.loads(name[start:end + 1]) if 0 <= start < end else {}
    except ValueError:
        return []
    works = []
    for entry in data.get("citationItems") or []:
        work = dict(entry.get("itemData") or {})
        uris = entry.get("uris") or ([entry["uri"]] if entry.get("uri") else [])
        if isinstance(uris, list) and uris:
            work["uris"] = uris
        works.append(work)
    return works


def cited_works(key, citation, mark=None):
    """A citation's works as Key's finder takes them to edit it ([{id, locator?, …}]): Key's own
    by their ids; another manager's (a Zotero reference mark, `mark` its name) matched with the
    library (office.citation.match). A work the library lacks stops the edit, so none is dropped
    from the citation unseen."""
    items = [dict(i) for i in citation.get("items") or [] if isinstance(i, dict)]
    if citation.get("format") == "key":
        return [i for i in items if i.get("id")]
    works = mark_works(mark or "")
    if len(works) != len(items):
        works = [{"id": i.get("id")} for i in items]
    found = key.run("office.citation.match", {"workspaceId": key.workspace_id, "works": works}) or {}
    matches = found.get("matches") or []
    missing = [w.get("title") or "an untitled work" for w, m in zip(works, matches + [{}] * len(works)) if not (m or {}).get("id")]
    if missing:
        raise KeyCiteError("not_in_library", "This citation cites %s, which your Key library does not have. Add %s to Key, then edit the citation again." % (", ".join(missing), "it" if len(missing) == 1 else "them"))
    return [dict(item, id=m["id"]) for item, m in zip(items, matches)]


def _item(pick):
    item = {"id": pick["id"]}
    for k in ITEM_KEYS:
        value = pick.get(k)
        if value in (None, "", False) or (k == "label" and value == "page"):
            continue
        item[k] = value if isinstance(value, bool) else str(value)
    return item


def cite(key, picks, note_index=0, fmt="key"):
    """One citation of picks ([{id, locator?}]) in the document's format: its text as Key formats
    it and, for Key's format, its pieces (one link per work: {text, href?}), for Zotero's the
    reference-mark name LibreOffice's Zotero plugin reads."""
    if fmt not in FORMATS:
        raise KeyCiteError("bad_format", ENDNOTE_NOTE if fmt == "endnote" else "No citation format %s." % fmt)
    items = [_item(p) for p in picks if p and p.get("id")]
    if not items:
        raise KeyCiteError("nothing_picked", "Pick a work to cite.")
    csl = key.run("library.cite.items", {"workspaceId": key.workspace_id, "ids": [i["id"] for i in items]})
    rendered = key.run("library.cite.render", {"workspaceId": key.workspace_id, "links": True, "citations": [{"items": items}]})
    first = ((rendered or {}).get("citations") or [{}])[0]
    text = first.get("text") or ""
    if not text:
        raise KeyCiteError("not_formatted", "Key could not format this citation.")
    params = {"items": items, "csl": csl.get("items", csl) if isinstance(csl, dict) else csl, "text": text, "format": fmt, "target": "libreoffice"}
    if fmt == "key" and first.get("pieces"):
        params["pieces"] = first["pieces"]
        if first.get("group"):
            params["group"] = first["group"]
    if note_index:
        params["noteIndex"] = note_index
    field = key.run("office.citation.field", params)
    if field.get("format") == "key":
        return {"format": "key", "text": field.get("text") or text, "pieces": field.get("pieces") or [], "group": field.get("group")}
    return {"format": field.get("format", fmt), "text": text, "code": field.get("code"), "mark": field.get("mark")}


def read(key, links, fields):
    """The document's citations and format as Key reads them ({format?, citations}): `links` its Key
    links in order ({href, text, between?}), `fields` its reference marks' names."""
    keyed = [link for link in links if link.get("href", "").startswith(("key://source/", "https://"))]
    return key.run("office.citation.read", {"links": keyed, "fields": list(fields)}) or {}


def document_format(chosen, found):
    """The format new citations take: the one chosen for the document, else its citations'."""
    if chosen in FORMATS:
        return chosen
    return found.get("format") if found.get("format") in FORMATS else "key"


def waiting(key, placed=()):
    """Review outputs Key sent to LibreOffice (review.output.outbox) not placed yet, newest first:
    [{id, label, marker, section, html, text}]. `placed` holds the ids already placed."""
    found = key.run("review.output.outbox", {"workspaceId": key.workspace_id, "target": "libreOffice"}) or {}
    done = set(placed or ())
    items = []
    for item in found.get("items") or []:
        payload = item.get("payload") or {}
        entry = {
            "id": "%s/%s@%s" % (item.get("reviewId"), item.get("outputId"), item.get("at")),
            "label": " · ".join(p for p in [item.get("review"), item.get("label") or item.get("outputId")] if p),
            "marker": payload.get("marker") or "",
            "section": section_name(payload.get("marker") or ""),
            "html": payload.get("html") or "",
            "text": payload.get("text") or "",
        }
        if entry["id"] not in done and (entry["html"] or entry["text"]):
            items.append(entry)
    return items


def section_name(marker):
    """The Writer section an output sits in, named for its marker (key-review:r/o → KeyReview r o),
    so sending it again replaces it."""
    rest = marker.split(":", 1)[-1]
    return "KeyReview " + "".join(c if c.isalnum() or c in "-_" else " " for c in rest).strip()


def html_document(item):
    """The output as a whole HTML file, for Writer's HTML import."""
    body = item["html"] or "<p>%s</p>" % item["text"].replace("&", "&amp;").replace("<", "&lt;")
    return '<!doctype html><html><head><meta charset="utf-8"></head><body>%s</body></html>' % body


def placed_file(env=None, home=None):
    return os.path.join(key_user_data(env, home), "addins", "libreoffice-key-cite-placed.json")


def load_placed(path):
    try:
        with open(path, encoding="utf-8") as f:
            value = json.load(f)
        return [str(v) for v in value] if isinstance(value, list) else []
    except (OSError, ValueError):
        return []


def save_placed(path, ids):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path + ".tmp", "w", encoding="utf-8") as f:
        json.dump(list(ids)[-200:], f)
    os.replace(path + ".tmp", path)
