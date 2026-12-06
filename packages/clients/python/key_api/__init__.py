"""A thin client for Key's local API (docs/api/README.md).

    from key_api import Client
    key = Client()                      # KEY_API_TOKEN, or key.pair("My script")
    hits = key.library.source_search(text="sleep", limit=20)
"""
from .client import Client, KeyApiError, find_url

__all__ = ["Client", "KeyApiError", "find_url"]
__version__ = "0.1.0"
