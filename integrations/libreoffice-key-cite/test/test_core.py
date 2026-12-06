"""Key Cite for LibreOffice without LibreOffice: finding Key, pairing as an add-in, searching, a
citation in the document's format built by Key (office.citation.field: Key's links or Zotero's
reference mark), and the document's format read back by Key (office.citation.read).

    python3 -I -m unittest discover -s integrations/libreoffice-key-cite/test
"""

import json
import os
import stat
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "src", "python", "pythonpath"))
import key_cite_core as core  # noqa: E402


class Stub:
    def __init__(self, routes):
        self.routes, self.calls = routes, []

    def __call__(self, url, body=None, token=None, timeout=30):
        path, _, query = url.partition("?")
        path = path.split("127.0.0.1:47616", 1)[-1]
        self.calls.append({"path": path, "query": query, "token": token, "body": body})
        return self.routes[path](body)


class CoreTest(unittest.TestCase):
    def test_finds_key_and_keeps_the_token_private(self):
        with tempfile.TemporaryDirectory() as home:
            env = {"KEY_USER_DATA": os.path.join(home, "Key")}
            with self.assertRaises(core.KeyCiteError) as off:
                core.api_origin(env)
            self.assertEqual(off.exception.code, "not_running")
            api = os.path.join(home, "Key", "plugins", "org.key.api")
            os.makedirs(api)
            with open(os.path.join(api, "connection.json"), "w") as f:
                json.dump({"version": 1, "port": 47616, "pid": 1}, f)
            self.assertEqual(core.api_origin(env), "http://127.0.0.1:47616")
            self.assertEqual(core.api_origin({"KEY_API_URL": "http://127.0.0.1:9/"}), "http://127.0.0.1:9")
            path = core.token_file(env)
            self.assertIsNone(core.load_token(path))
            core.save_token(path, "key_t", "w1")
            self.assertEqual(core.load_token(path), {"token": "key_t", "workspaceId": "w1"})
            self.assertEqual(stat.S_IMODE(os.stat(path).st_mode), 0o600)
            core.forget_token(path)
            self.assertIsNone(core.load_token(path))
        self.assertEqual(core.pair_code(lambda: 0.0123), "012-300")

    def test_pairs_searches_and_cites_as_zotero(self):
        csl = [{"id": "s1", "type": "article-journal", "title": "Sleep and memory"}]
        stub = Stub({
            "/v1/pair": lambda b: {"token": "key_t", "workspaceId": "w1"},
            "/v1/actions/library.source.search": lambda b: {"ok": True, "result": {"hits": [{"sourceId": "s1", "source": {"title": "Sleep and memory", "year": 2020, "creators": [{"family": "Doe"}, {"family": "Roe"}]}}]}},
            "/v1/actions/library.cite.items": lambda b: {"ok": True, "result": csl},
            "/v1/actions/library.cite.render": lambda b: {"ok": True, "result": {"citations": [{"text": "(Doe & Roe, 2020, p. 12)"}]}},
            "/v1/actions/office.citation.field": lambda b: {"ok": True, "result": {"format": "zotero", "code": " ADDIN ZOTERO_ITEM CSL_CITATION {} ", "mark": "ZOTERO_ITEM CSL_CITATION {} RND1"}},
        })
        origin = "http://127.0.0.1:47616"
        token, workspace = core.pair(origin, "123-456", post=stub)
        self.assertEqual(stub.calls[0]["body"], {"name": "Key Cite for LibreOffice", "code": "123-456", "addin": True})
        key = core.Client(origin, token, workspace, post=stub)
        self.assertEqual(core.search(key, "sleep"), [{"id": "s1", "label": "Doe, Roe · 2020 · Sleep and memory"}])
        self.assertEqual((stub.calls[1]["query"], stub.calls[1]["token"]), ("workspaceId=w1", "key_t"))
        cited = core.cite(key, [{"id": "s1", "locator": "12"}], fmt="zotero")
        self.assertEqual(cited["mark"], "ZOTERO_ITEM CSL_CITATION {} RND1")
        self.assertEqual(cited["text"], "(Doe & Roe, 2020, p. 12)")
        self.assertEqual(stub.calls[-2]["body"]["links"], True)
        self.assertEqual(stub.calls[-1]["body"], {"items": [{"id": "s1", "locator": "12"}], "csl": csl, "text": "(Doe & Roe, 2020, p. 12)", "format": "zotero", "target": "libreoffice"})
        with self.assertRaises(core.KeyCiteError):
            core.cite(key, [])
        with self.assertRaises(core.KeyCiteError) as endnote:
            core.cite(key, [{"id": "s1"}], fmt="endnote")
        self.assertEqual(str(endnote.exception), core.ENDNOTE_NOTE)

    def test_picks_in_keys_finder_and_keeps_each_works_details(self):
        picked = [{"id": "s1", "locator": "12", "label": "page", "prefix": "see"}, {"id": "s2", "suppressAuthor": True}, {"label": "x"}]
        stub = Stub({
            "/v1/actions/office.citation.pick": lambda b: {"ok": True, "result": {"items": picked}},
            "/v1/actions/library.cite.items": lambda b: {"ok": True, "result": []},
            "/v1/actions/library.cite.render": lambda b: {"ok": True, "result": {"citations": [{"text": "(see Doe, 2020, p. 12; 2021)"}]}},
            "/v1/actions/office.citation.field": lambda b: {"ok": True, "result": {"format": "zotero", "mark": "M"}},
        })
        key = core.Client("http://127.0.0.1:47616", "key_t", "w1", post=stub)
        picks = core.pick(key, ["s9"])
        self.assertEqual(stub.calls[0]["body"], {"workspaceId": "w1", "mode": "insert", "cited": [{"id": "s9"}]})
        self.assertEqual([p["id"] for p in picks], ["s1", "s2"])
        core.cite(key, picks, fmt="zotero")
        self.assertEqual(stub.calls[-1]["body"]["items"], [{"id": "s1", "locator": "12", "prefix": "see"}, {"id": "s2", "suppressAuthor": True}])
        closed = Stub({"/v1/actions/office.citation.pick": lambda b: {"ok": True, "result": {"items": None}}})
        self.assertEqual(core.pick(core.Client("http://127.0.0.1:47616", "key_t", "w1", post=closed)), [])

    def test_edits_a_citation_in_keys_finder_and_matches_another_managers_works(self):
        mark = 'ZOTERO_ITEM CSL_CITATION {"citationItems":[{"uris":["http://zotero.org/users/1/items/ABCD1234"],"itemData":{"title":"Zot","DOI":"10.1/z"},"locator":"12"},{"uri":"http://zotero.org/users/1/items/EFGH5678","itemData":{"title":"Gone"}}]} RNDx'
        self.assertEqual(core.mark_works(mark), [{"title": "Zot", "DOI": "10.1/z", "uris": ["http://zotero.org/users/1/items/ABCD1234"]}, {"title": "Gone", "uris": ["http://zotero.org/users/1/items/EFGH5678"]}])
        self.assertEqual(core.mark_works("ADDIN EN.CITE x"), [])
        matches = [{"id": "z1", "certain": True}, {"id": None, "certain": False}]
        answer = {"items": [{"id": "z1", "locator": "12"}]}
        stub = Stub({
            "/v1/actions/office.citation.match": lambda b: {"ok": True, "result": {"matches": matches}},
            "/v1/actions/office.citation.pick": lambda b: {"ok": True, "result": answer},
        })
        key = core.Client("http://127.0.0.1:47616", "key_t", "w1", post=stub)
        zotero = {"format": "zotero", "items": [{"id": "http://zotero.org/users/1/items/ABCD1234", "locator": "12"}, {"id": "http://zotero.org/users/1/items/EFGH5678"}]}
        with self.assertRaises(core.KeyCiteError) as gone:
            core.cited_works(key, zotero, mark)
        self.assertIn("Gone", str(gone.exception))
        self.assertEqual(stub.calls[-1]["body"]["works"], core.mark_works(mark))
        matches[1] = {"id": "g1", "certain": False}
        self.assertEqual(core.cited_works(key, zotero, mark), [{"id": "z1", "locator": "12"}, {"id": "g1"}])
        self.assertEqual(core.cited_works(key, {"format": "key", "items": [{"id": "s1", "prefix": "see"}]}), [{"id": "s1", "prefix": "see"}])
        self.assertEqual(core.edit(key, [{"id": "z1", "locator": "12", "label": "page"}]), [{"id": "z1", "locator": "12"}])
        self.assertEqual(stub.calls[-1]["body"], {"workspaceId": "w1", "mode": "edit", "initial": [{"id": "z1", "locator": "12"}]})
        answer["items"] = []
        self.assertEqual(core.edit(key, [{"id": "z1"}]), [])
        answer["items"] = None
        self.assertIsNone(core.edit(key, [{"id": "z1"}]))

    def test_cites_in_keys_format_and_reads_the_documents_format(self):
        pieces = [{"text": "(Doe, ", "href": "key://source/s1?g=g1&n=0", "works": [0]}, {"text": "Roe)", "href": "key://source/s2?g=g1&n=1", "works": [1]}]
        stub = Stub({
            "/v1/actions/library.cite.items": lambda b: {"ok": True, "result": []},
            "/v1/actions/library.cite.render": lambda b: {"ok": True, "result": {"citations": [{"text": "(Doe, Roe)", "pieces": pieces, "group": "g1"}]}},
            "/v1/actions/office.citation.field": lambda b: {"ok": True, "result": {"format": "key", "text": "(Doe, Roe)", "pieces": b["pieces"], "group": b["group"]}},
            "/v1/actions/office.citation.read": lambda b: {"ok": True, "result": {"format": "zotero" if b["fields"] else "key", "citations": []}},
        })
        key = core.Client("http://127.0.0.1:47616", "key_t", "w1", post=stub)
        cited = core.cite(key, [{"id": "s1"}, {"id": "s2"}])
        self.assertEqual(cited, {"format": "key", "text": "(Doe, Roe)", "pieces": pieces, "group": "g1"})
        self.assertEqual(stub.calls[-1]["body"]["pieces"], pieces)
        links = [{"href": "key://source/s1?g=g1&n=0", "text": "(Doe, "}, {"href": "mailto:x@y", "text": "mail", "between": ""}]
        self.assertEqual(core.read(key, links, []), {"format": "key", "citations": []})
        self.assertEqual(stub.calls[-1]["body"], {"links": links[:1], "fields": []})
        found = core.read(key, [], ["ZOTERO_ITEM CSL_CITATION {} RND1"])
        self.assertEqual(core.document_format(None, found), "zotero")
        self.assertEqual(core.document_format("key", found), "key")
        self.assertEqual(core.document_format(None, {}), "key")

    def test_keys_refusals_carry_their_code_and_status(self):
        class Response:
            def __init__(self):
                self.status = 200

            def __enter__(self):
                return self

            def __exit__(self, *a):
                return False

            def read(self):
                return b'{"ok": false, "error": {"code": "scope_denied", "message": "Not for add-ins"}}'

        with self.assertRaises(core.KeyCiteError) as denied:
            core.http_json("http://127.0.0.1:1/v1/actions/x", {}, "key_t", opener=lambda request, timeout: Response())
        self.assertEqual((denied.exception.code, str(denied.exception)), ("scope_denied", "Not for add-ins"))

    def test_outputs_key_sent_wait_until_placed(self):
        def item(output, at, html):
            return {"reviewId": "r1", "review": "Sleep review", "outputId": output, "label": "PRISMA flow diagram" if output == "prisma" else "", "at": at, "payload": {"marker": "key-review:r1/" + output, "html": html}}

        stub = Stub({"/v1/actions/review.output.outbox": lambda b: {"ok": True, "result": {"items": [item("prisma", 2, "<figure/>"), item("forest", 1, "<img/>"), item("empty", 0, "")]}}})
        key = core.Client("http://127.0.0.1:47616", "key_t", "w1", post=stub)
        found = core.waiting(key, ["r1/forest@1"])
        self.assertEqual(stub.calls[0]["body"], {"workspaceId": "w1", "target": "libreOffice"})
        self.assertEqual(found, [{"id": "r1/prisma@2", "label": "Sleep review · PRISMA flow diagram", "marker": "key-review:r1/prisma", "section": "KeyReview r1 prisma", "html": "<figure/>", "text": ""}])
        self.assertIn("<body><figure/></body>", core.html_document(found[0]))
        with tempfile.TemporaryDirectory() as home:
            path = core.placed_file({"KEY_USER_DATA": home})
            self.assertEqual(core.load_placed(path), [])
            core.save_placed(path, ["a", "b"])
            self.assertEqual(core.load_placed(path), ["a", "b"])


if __name__ == "__main__":
    unittest.main()
