"""What every generated namespace stands on: a client's `run`."""
from typing import Any, Dict, Mapping, Optional


class Namespace:
    def __init__(self, client: Any) -> None:
        self._client = client

    def _run(self, name: str, params: Optional[Mapping[str, Any]], kwargs: Dict[str, Any]) -> Any:
        merged = dict(params or {})
        merged.update(kwargs)
        return self._client.run(name, merged)
