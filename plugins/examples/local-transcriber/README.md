# Local Transcriber (example plugin)

A third-party Key plugin that provides the `media.transcriber` seam with a speech engine you
run yourself on this Mac. It shows two things:

- **`localService`**, the opt-in permission for a service on this computer. The manifest asks
  for port 8178 only; the kernel's `net.decide` allows `http://127.0.0.1:8178` (and
  `localhost`, `[::1]`) for this plugin and nothing else on this Mac or the local network. The
  install sheet shows the port and the reason before you install it.
- **Providing a seam.** `media.transcriber` has one active provider. Key's own Transcription
  plugin (`org.key.transcribe`) is the default; pick this one on its page in Settings › Plugins
  (Provides › Use This Plugin) when you prefer your own engine. The manifest's
  `provides[].actions` names the plugin's own action for each of the seam's: from then on
  `media.transcribe`, `media.transcribe.models` and `media.transcribe.cancel`, from any caller,
  run as `com.example.local-transcriber.transcribe`, `.models` and `.cancel`. While the plugin
  is off or uninstalled Key's own transcriber answers, and the reply's `notice` says why.

It contributes an item context-menu action, *Transcribe with local engine*
(`com.example.local-transcriber.transcribe {workspaceId, source, language?}`), which reads the
source's file location with `library.media.get`, asks the engine for the speech, and saves it
with `library.media.attachTranscript`, so search and citing work as for any transcript.

## The engine

Any server on `127.0.0.1:8178` that answers

```
POST /transcribe   {"path": "/path/to/recording.m4a", "language": "auto"}
→ 200 {"language": "en", "segments": [{"start": 0.0, "end": 2.4, "text": "Hello."}, …]}
```

will do. The plugin sends the file's location, not its bytes: the engine runs on the same Mac
and reads the file itself. A small adapter around whisper.cpp or faster-whisper is enough; for
example, with `pip install faster-whisper`:

```python
# engine.py: python3 engine.py, then leave it running
import json
from http.server import BaseHTTPRequestHandler, HTTPServer
from faster_whisper import WhisperModel

model = WhisperModel("small")

class Engine(BaseHTTPRequestHandler):
    def do_POST(self):
        asked = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        lang = None if asked.get("language") in (None, "auto") else asked["language"]
        segments, info = model.transcribe(asked["path"], language=lang)
        body = json.dumps({"language": info.language, "segments": [{"start": s.start, "end": s.end, "text": s.text} for s in segments]}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(body)

HTTPServer(("127.0.0.1", 8178), Engine).serve_forever()
```

## Run it

Build the worker bundle, then either install it or load it in developer mode:

```sh
node plugins/examples/local-transcriber/build.mjs
```

- **Install:** Settings › Plugins › Install Plugin… (or *Install Plugin…* in the command
  palette), choose `plugins/examples/local-transcriber`, read what it asks for, Install. It is
  added turned off: switch it on in the list. Its code loads the next time Key starts. Key
  copies the package and records its digest: a rebuild here does not reach the copy (uninstall,
  then install again), and if the copy's files change, Key stops loading it.
- **Developer mode:**
  `KEY_PLUGIN_DEV=$PWD/plugins/examples/local-transcriber npm run start -w @key/electron`
