"""Key's local API (docs/api/README.md): finding Key, pairing, the workspace, `run`, events.

Standard library only. Key listens on 127.0.0.1; the token is a bearer token.
"""
import json
import os
import random
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any, Callable, Dict, Iterator, Mapping, Optional

from ._actions import ACTIONS, NAMESPACES

DEFAULT_URL = "http://127.0.0.1:47616"


class KeyApiError(Exception):
    """An answer from Key that is not a result: `code` is Key's (`invalid_params`, `not_found`,
    `unauthorized`…), `status` the HTTP status."""

    def __init__(self, code: str, message: str, status: int = 0, action: Optional[str] = None) -> None:
        super().__init__(f"{code}: {message}")
        self.code, self.message, self.status, self.action = code, message, status, action


def _user_data() -> Path:
    if os.environ.get("KEY_USER_DATA"):
        return Path(os.environ["KEY_USER_DATA"])
    if sys.platform == "darwin":
        return Path.home() / "Library" / "Application Support" / "Key"
    if sys.platform == "win32":
        return Path(os.environ.get("APPDATA", Path.home())) / "Key"
    return Path(os.environ.get("XDG_CONFIG_HOME", Path.home() / ".config")) / "Key"


def find_url() -> str:
    """`KEY_API_URL`, else the connection file Key writes while its API listens, else the default."""
    if os.environ.get("KEY_API_URL"):
        return os.environ["KEY_API_URL"].rstrip("/")
    try:
        connection = json.loads((_user_data() / "plugins" / "org.key.api" / "connection.json").read_text())
        return str(connection["url"]).rstrip("/")
    except (OSError, ValueError, KeyError):
        return DEFAULT_URL


class Client:
    """A connection to Key. `token` defaults to `KEY_API_TOKEN`; `workspace_id` to
    `KEY_WORKSPACE`, else the first workspace the token may use.

    Actions are methods by namespace: `client.library.source_search(text="sleep")`, or
    `client.run("library.source.search", {"text": "sleep"})`."""

    def __init__(self, url: Optional[str] = None, token: Optional[str] = None, workspace_id: Optional[str] = None, timeout: float = 120.0) -> None:
        self.url = (url or find_url()).rstrip("/")
        self.token = token or os.environ.get("KEY_API_TOKEN")
        self._workspace_id = workspace_id or os.environ.get("KEY_WORKSPACE")
        # An id given in code is used as is; a name (or none) is looked up once in the session.
        self._workspace_resolved = bool(workspace_id)
        self.timeout = timeout

    def __getattr__(self, name: str) -> Any:
        namespace = NAMESPACES.get(name)
        if namespace is None:
            raise AttributeError(name)
        bound = namespace(self)
        setattr(self, name, bound)
        return bound

    # Transport ---------------------------------------------------------------------------

    def _request(self, method: str, path: str, body: Any = None, query: Optional[Mapping[str, str]] = None, auth: bool = True, timeout: Optional[float] = None) -> Any:
        url = self.url + path + (("?" + urllib.parse.urlencode(query)) if query else "")
        data = None if body is None else json.dumps(body).encode("utf-8")
        request = urllib.request.Request(url, data=data, method=method)
        if data is not None:
            request.add_header("Content-Type", "application/json")
        if auth:
            if not self.token:
                raise KeyApiError("unauthorized", "No token: pair with Client.pair() or set KEY_API_TOKEN")
            request.add_header("Authorization", f"Bearer {self.token}")
        try:
            with urllib.request.urlopen(request, timeout=timeout or self.timeout) as response:
                text = response.read().decode("utf-8")
        except urllib.error.HTTPError as e:
            text = e.read().decode("utf-8", "replace")
            try:
                error = json.loads(text).get("error") or {}
            except ValueError:
                error = {}
            raise KeyApiError(error.get("code", "http_error"), error.get("message", text or e.reason), e.code, error.get("action")) from None
        except urllib.error.URLError as e:
            raise KeyApiError("unreachable", f"Key does not answer at {self.url}: is it open with its local API on? ({e.reason})") from None
        return json.loads(text) if text else None

    # Discovery, pairing, session ---------------------------------------------------------

    def info(self) -> Dict[str, Any]:
        """The app and its API version (no token needed)."""
        return self._request("GET", "/v1/info", auth=False)

    def pair(self, name: str, read_only: bool = False, workspace: Optional[str] = None, code: Optional[str] = None, show_code: Callable[[str], None] = lambda c: print(f"Key asks to allow this client; check that it shows the code {c}")) -> str:
        """Asks the person at Key to allow this client and waits for their answer. Keeps and
        returns the token: store it in your secret store, Key shows it only once."""
        code = code or f"{random.randint(0, 999):03d}-{random.randint(0, 999):03d}"
        show_code(code)
        answer = self._request("POST", "/v1/pair", {"name": name, "code": code, "readOnly": read_only, **({"workspace": workspace} if workspace else {})}, auth=False, timeout=600)
        self.token = answer["token"]
        if answer.get("workspaceId") and not self._workspace_id:
            self._workspace_id, self._workspace_resolved = answer["workspaceId"], True
        return self.token

    def session(self) -> Dict[str, Any]:
        """This client's grant and the workspaces it may use."""
        return self._request("GET", "/v1/session")

    def logout(self) -> None:
        """Revokes this client in Key."""
        self._request("DELETE", "/v1/session")
        self.token = None

    @property
    def workspace_id(self) -> str:
        """The workspace calls act in: the one given (an id, or a name from KEY_WORKSPACE),
        else the first this client may use."""
        if not self._workspace_resolved:
            workspaces = self.session().get("workspaces", [])
            if not self._workspace_id:
                if not workspaces:
                    raise KeyApiError("no_workspace", "This client may use no workspace")
                self._workspace_id = workspaces[0]["id"]
            else:
                match = next((w for w in workspaces if self._workspace_id in (w.get("id"), w.get("name"))), None)
                if match:
                    self._workspace_id = match["id"]
            self._workspace_resolved = True
        return self._workspace_id

    @workspace_id.setter
    def workspace_id(self, value: str) -> None:
        self._workspace_id, self._workspace_resolved = value, True

    # Actions -----------------------------------------------------------------------------

    def actions(self) -> Dict[str, Any]:
        """The actions this client may call, with their schemas."""
        return self._request("GET", "/v1/actions", query={"workspaceId": self.workspace_id})

    def run(self, name: str, params: Optional[Mapping[str, Any]] = None, **kwargs: Any) -> Any:
        """Runs an action and answers its result; raises KeyApiError for Key's errors."""
        body = {k: v for k, v in {**dict(params or {}), **kwargs}.items() if v is not None}
        workspace = self.workspace_id
        if ACTIONS.get(name) and "workspaceId" not in body:
            body["workspaceId"] = workspace
        answer = self._request("POST", f"/v1/actions/{name}", body, {"workspaceId": workspace})
        if not answer.get("ok", False):
            error = answer.get("error") or {}
            raise KeyApiError(error.get("code", "execution_failed"), error.get("message", "The action failed"), 0, error.get("action", name))
        return answer.get("result")

    # Events ------------------------------------------------------------------------------

    def events(self, cursor: Optional[str] = None, last_event_id: Optional[str] = None) -> Iterator[Dict[str, Any]]:
        """Key's server-sent events for the workspace, as `{"event", "id", "data"}` dicts:
        `change` (`{workspaceId, name}`) and `action-result`. Pass the last `id` back as
        `last_event_id` (or a kernel cursor `k<seq>` as `cursor`) to resume."""
        query = {"workspaceId": self.workspace_id, **({"cursor": cursor} if cursor else {})}
        request = urllib.request.Request(f"{self.url}/v1/events?{urllib.parse.urlencode(query)}")
        request.add_header("Authorization", f"Bearer {self.token}")
        request.add_header("Accept", "text/event-stream")
        if last_event_id:
            request.add_header("Last-Event-ID", last_event_id)
        try:
            response = urllib.request.urlopen(request, timeout=None)
        except urllib.error.HTTPError as e:
            raise KeyApiError("replay_unavailable" if e.code == 409 else "http_error", e.reason, e.code) from None
        with response:
            event: Dict[str, Any] = {}
            data = []
            for raw in response:
                line = raw.decode("utf-8").rstrip("\r\n")
                if not line:
                    if data:
                        text = "\n".join(data)
                        try:
                            event["data"] = json.loads(text)
                        except ValueError:
                            event["data"] = text
                        event.setdefault("event", "message")
                        yield event
                    event, data = {}, []
                elif line.startswith(":"):
                    continue
                else:
                    field, _, value = line.partition(":")
                    value = value[1:] if value.startswith(" ") else value
                    if field == "data":
                        data.append(value)
                    elif field in ("event", "id"):
                        event[field] = value
