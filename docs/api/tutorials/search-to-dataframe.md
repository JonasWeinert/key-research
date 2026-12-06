# Search results as a DataFrame (Python)

Run a search in your library and work with the hits in pandas.

```sh
pip install ./packages/clients/python pandas
```

## Connect

```python
from key_api import Client

key = Client()          # uses KEY_API_TOKEN; KEY_WORKSPACE picks a workspace by name or id
if not key.token:
    token = key.pair("Search notebook")   # Key asks you to allow it; store the token safely
print(key.session()["workspaces"])
```

## Search

`library.source.search` runs the same keyword, semantic or hybrid search as Key's search field.
Each hit is a source with its score and the passages that matched.

```python
found = key.library.source_search(text="sleep deprivation memory", mode="hybrid", limit=50, passagesPerSource=2)
```

## Into a DataFrame

```python
import pandas as pd

def year(source):
    date = (source or {}).get("fields", {}).get("date", "")
    return int(date[:4]) if date[:4].isdigit() else None

def authors(source):
    return "; ".join(c.get("lastName") or c.get("name", "") for c in (source or {}).get("creators", []))

rows = [
    {
        "id": hit["sourceId"],
        "title": hit["title"],
        "authors": authors(hit.get("source")),
        "year": year(hit.get("source")),
        "score": hit["score"],
        "passage": hit["passages"][0]["snippet"] if hit["passages"] else "",
    }
    for hit in found["hits"]
]
df = pd.DataFrame(rows).sort_values("score", ascending=False)
df.groupby("year").size().plot(kind="bar")
```

## Keep it current

Key sends a `change` event when the library changes; search again when one arrives:

```python
for event in key.events():
    if event["event"] == "change" and event["data"]["name"].startswith("library"):
        found = key.library.source_search(text="sleep deprivation memory", mode="hybrid", limit=50)
```
