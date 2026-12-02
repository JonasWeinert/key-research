#!/usr/bin/env python3
"""DeckCraft's command registry (vendor/key-pptx/crates/engine/src/cmd*), as the ribbon's fixture.

Reads every `cmd!(…)` in the engine's command modules and writes
src/ribbon/__fixtures__/command-locations.json: `[{id, label, location, shortcut, params}]`, `location`
being `Tab › Group` as docx-ui's fixture has it ("" for commands outside the ribbon). The ribbon
test checks each ribbon command against the tabs (ribbon/tabs.test.ts). Run it again after a
key-pptx update:  python3 tools/command-locations.py
"""
import json, os, re, sys

here = os.path.dirname(os.path.abspath(__file__))
repo = os.path.abspath(os.path.join(here, "../../../../.."))
engine = os.path.join(repo, "vendor/key-pptx/crates/engine/src")
out = os.path.join(here, "../src/ribbon/__fixtures__/command-locations.json")


def macro_calls(text):
    for m in re.finditer(r"\bcmd!\(", text):
        i, depth, start = m.end(), 1, m.end()
        in_str = False
        while i < len(text) and depth:
            c = text[i]
            if in_str:
                if c == "\\":
                    i += 1
                elif c == '"':
                    in_str = False
            elif c == '"':
                in_str = True
            elif c in "([{":
                depth += 1
            elif c in ")]}":
                depth -= 1
            i += 1
        yield text[start : i - 1]


def split_top(body):
    parts, depth, cur, in_str, i = [], 0, "", False, 0
    while i < len(body):
        c = body[i]
        if in_str:
            cur += c
            if c == "\\":
                cur += body[i + 1]
                i += 1
            elif c == '"':
                in_str = False
        elif c == '"':
            in_str = True
            cur += c
        elif c in "([{":
            depth += 1
            cur += c
        elif c in ")]}":
            depth -= 1
            cur += c
        elif c == "," and depth == 0:
            parts.append(cur.strip())
            cur = ""
        else:
            cur += c
        i += 1
    if cur.strip():
        parts.append(cur.strip())
    return parts


def unq(s):
    return json.loads(s) if s.startswith('"') else s


rows = []
for d, _, files in os.walk(engine):
    for f in sorted(files):
        if not f.endswith(".rs") or f.endswith("_tests.rs") or f == "tests.rs":
            continue
        text = open(os.path.join(d, f), encoding="utf-8").read()
        for body in macro_calls(text):
            parts = split_top(body)
            first = parts[0].split()
            if len(first) == 2:  # `noundo "id"`
                parts[0] = first[1]
            if len(parts) < 4 or not parts[0].startswith('"'):
                continue
            menu = re.findall(r'"((?:[^"\\]|\\.)*)"', parts[2])
            shortcut = re.match(r'Some\("(.*)"\)', parts[3])
            rows.append({"id": unq(parts[0]), "label": unq(parts[1]), "location": " › ".join(menu), "shortcut": shortcut.group(1) if shortcut else "", "params": unq(parts[4]) if parts[4].startswith('"') else ""})

rows.sort(key=lambda r: r["id"])
seen = set()
rows = [r for r in rows if not (r["id"] in seen or seen.add(r["id"]))]
os.makedirs(os.path.dirname(out), exist_ok=True)
with open(out, "w", encoding="utf-8") as fh:
    json.dump(rows, fh, ensure_ascii=False, indent=1)
    fh.write("\n")
print(f"{len(rows)} commands, {sum(1 for r in rows if r['location'])} with a place -> {os.path.relpath(out)}", file=sys.stderr)
