"""Explanation-sources spike, ES-Q3: which lesson names have a Wikipedia article of their own.

Reads the lesson names written by packages/core/scripts/research/explanation-lines.ts (a JSON file)
and the vendored ECO files, builds candidate titles from each name's own parts, and resolves them
with the MediaWiki API in batches of 50 titles (redirects, disambiguation flag, categories), one
request at a time with at least 1.1 s between requests. Then fetches the plain-text intro of each
matched article (batched) and keeps only its length and a check result. No article text is written.

Usage (from tools/pipeline):
  .venv/bin/python -m research.wikipedia_names REPS.json OUT.json

Matching rule (see docs/shaping/spike-explanation-sources.md, ES-Q3):
- Candidates come only from the ECO name's own parts: "Family: V1, ..., Vn" gives, for the deepest
  part Vn, the titles "Family: V1, ..., Vn", "Family, Vn" and "Vn"; for the family, "Family". Each
  is tried with "Defense" and "Defence", and with "-" and an en dash between surnames.
- A candidate counts when it resolves (through redirects) to a page that is not a disambiguation
  page, is not a redirect to a section, and is in a category whose name contains "chess opening".
- The deepest name has an article of its own when a deepest-part candidate resolves to an article
  other than the family's.
- Check: the intro of the matched article contains the ECO line's last move in SAN.
"""

import hashlib
import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

API = "https://en.wikipedia.org/w/api.php"
AGENT = "OpeningTrainer/0.1 (open-source chess opening trainer; https://github.com/gauerle/openchess)"
ECO_DIR = Path(__file__).resolve().parents[3] / "packages" / "core" / "data" / "eco"

requests_made = 0
_last = 0.0


def api(params: dict) -> dict:
    """One API call; with WIKI_CACHE set, responses are kept in that directory and reused."""
    global requests_made, _last
    query = urllib.parse.urlencode({"format": "json", "formatversion": "2", "origin": "*", **params})
    cache = os.environ.get("WIKI_CACHE")
    path = Path(cache) / (hashlib.sha256(query.encode()).hexdigest() + ".json") if cache else None
    if path and path.exists():
        return json.loads(path.read_text())
    wait = 1.1 - (time.monotonic() - _last)
    if wait > 0:
        time.sleep(wait)
    req = urllib.request.Request(f"{API}?{query}", headers={"Api-User-Agent": AGENT, "User-Agent": AGENT})
    with urllib.request.urlopen(req, timeout=60) as resp:
        body = json.load(resp)
    _last = time.monotonic()
    requests_made += 1
    if "error" in body:
        raise RuntimeError(body["error"])
    if path:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(body))
    return body


def spellings(title: str) -> list[str]:
    out = []
    for a in (title, title.replace("Defense", "Defence")):
        for b in (a, re.sub(r"(?<=[A-Za-zčćšžéöü])-(?=[A-Z])", "–", a)):
            if b not in out:
                out.append(b)
    return out


def parts(name: str) -> tuple[str, list[str]]:
    family, _, rest = name.partition(": ")
    return family, [v.strip() for v in rest.split(",")] if rest else []


def candidates(name: str) -> tuple[list[str], list[str]]:
    """(deepest-part candidates, family candidates)."""
    family, variations = parts(name)
    fam = spellings(family)
    if not variations:
        return fam, fam
    last = variations[-1]
    deep: list[str] = []
    for t in (name, f"{family}, {last}", last):
        for s in spellings(t):
            if s not in deep:
                deep.append(s)
    return deep, fam


SAN = re.compile(r"(?<![A-Za-z0-9])((?:[KQRBN][a-h]?[1-8]?x?[a-h][1-8])|(?:[a-h]x[a-h][1-8](?:=[QRBN])?)|(?:[a-h][1-8](?:=[QRBN])?)|O-O-O|O-O)(?![A-Za-z0-9])")


def lead_has_line(intro: str, sans: list[str]) -> bool:
    """The intro's SAN tokens, in order, contain the ECO line's moves as one contiguous run."""
    tokens = SAN.findall(intro.replace("\u2026", " ").replace("0-0-0", "O-O-O").replace("0-0", "O-O"))
    n = len(sans)
    return n > 0 and any(tokens[i : i + n] == sans for i in range(len(tokens) - n + 1))


def eco_sans(name: str) -> list[str]:
    """The moves (SAN, no check signs) of the shortest ECO line with this exact name."""
    best: list[str] | None = None
    for f in "abcde":
        for line in (ECO_DIR / f"{f}.tsv").read_text(encoding="utf8").splitlines()[1:]:
            _eco, n, pgn = line.split("\t")
            if n == name:
                moves = [m.rstrip("+#") for m in pgn.split() if not m.endswith(".")]
                if best is None or len(moves) < len(best):
                    best = moves
    return best or []


def last_san(name: str) -> str | None:
    """The last move (SAN, no check signs) of the shortest ECO line with this exact name."""
    best = None
    for f in "abcde":
        for line in (ECO_DIR / f"{f}.tsv").read_text(encoding="utf8").splitlines()[1:]:
            _eco, n, pgn = line.split("\t")
            if n == name:
                moves = [m for m in pgn.split() if not m.endswith(".")]
                if best is None or len(moves) < len(best):
                    best = moves
    return best[-1].rstrip("+#") if best else None


def resolve(titles: list[str]) -> dict[str, dict]:
    """title -> {target, fragment, disambiguation, chess, missing}."""
    out: dict[str, dict] = {}
    for i in range(0, len(titles), 50):
        batch = titles[i : i + 50]
        params = {
            "action": "query",
            "titles": "|".join(batch),
            "redirects": "1",
            "prop": "pageprops|categories",
            "ppprop": "disambiguation",
            "cllimit": "max",
            "clshow": "!hidden",
        }
        pages: dict[str, dict] = {}
        normalized: dict[str, str] = {}
        redirects: dict[str, dict] = {}
        cont: dict = {}
        while True:
            body = api({**params, **cont})
            q = body.get("query", {})
            for n in q.get("normalized", []):
                normalized[n["from"]] = n["to"]
            for r in q.get("redirects", []):
                redirects[r["from"]] = r
            for p in q.get("pages", []):
                page = pages.setdefault(p["title"], {"missing": p.get("missing", False), "cats": set(), "disambig": False})
                page["cats"].update(c["title"] for c in p.get("categories", []))
                if "disambiguation" in p.get("pageprops", {}):
                    page["disambig"] = True
            if "continue" not in body:
                break
            cont = body["continue"]
        for t in batch:
            n = normalized.get(t, t)
            r = redirects.get(n)
            target = r["to"] if r else n
            page = pages.get(target, {"missing": True, "cats": set(), "disambig": False})
            out[t] = {
                "target": target,
                "fragment": (r or {}).get("tofragment"),
                "missing": bool(page["missing"]),
                "disambiguation": page["disambig"],
                "chess": any("chess opening" in c.lower() for c in page["cats"]),
            }
    return out


def ok(r: dict | None) -> bool:
    return bool(r) and not r["missing"] and not r["disambiguation"] and not r["fragment"] and r["chess"]


def intros(titles: list[str]) -> dict[str, str]:
    out: dict[str, str] = {}
    for i in range(0, len(titles), 20):
        batch = titles[i : i + 20]
        body = api({"action": "query", "titles": "|".join(batch), "prop": "extracts", "exintro": "1",
                    "explaintext": "1", "exlimit": "20"})
        for p in body.get("query", {}).get("pages", []):
            out[p["title"]] = p.get("extract", "")
    return out


def main(reps_path: str, out_path: str) -> None:
    reps = json.loads(Path(reps_path).read_text())
    names: dict[str, list[str]] = {}
    for r in reps:
        for lesson in r["lessons"]:
            names.setdefault(lesson["name"], [])
            if r["label"] not in names[lesson["name"]]:
                names[lesson["name"]].append(r["label"])
    titles: list[str] = []
    for n in names:
        deep, fam = candidates(n)
        for t in deep + fam:
            if t not in titles:
                titles.append(t)
    resolved = resolve(titles)

    rows = []
    for n, labels in sorted(names.items()):
        deep, fam = candidates(n)
        fam_hit = next((resolved[t] for t in fam if ok(resolved[t])), None)
        family_target = fam_hit["target"] if fam_hit else None
        deep_hit = next((resolved[t] | {"via": t} for t in deep if ok(resolved[t])), None)
        own = None
        if deep_hit and (not parts(n)[1] or deep_hit["target"] != family_target):
            own = deep_hit["target"]
        sections = sorted({f'{resolved[t]["target"]}#{resolved[t]["fragment"]}' for t in deep if resolved[t]["fragment"]})
        rows.append({"name": n, "repertoires": labels, "own": own, "via": deep_hit["via"] if own else None,
                     "family": family_target, "sections": sections, "last_san": last_san(n)})

    articles = sorted({r["own"] for r in rows if r["own"]} | {r["family"] for r in rows if r["family"]})
    text = intros(articles)
    for r in rows:
        for key in ("own", "family"):
            t = r[key]
            if t:
                intro = text.get(t, "")
                r[f"{key}_lead_chars"] = len(intro)
                r[f"{key}_lead_has_last_move"] = bool(r["last_san"]) and r["last_san"] in intro
                r[f"{key}_lead_has_line"] = lead_has_line(intro, eco_sans(r["name"]))
                r[f"{key}_lead_sentences"] = len(re.findall(r"[.!?](?:\s|$)", intro))
    # Rejected candidates that resolved to a page, for the check of the rule.
    rejected = sorted(
        {(t, v["target"], "disambiguation" if v["disambiguation"] else "section" if v["fragment"] else "not chess")
         for t, v in resolved.items() if not v["missing"] and not ok(v)}
    )
    Path(out_path).write_text(json.dumps({"rows": rows, "rejected": rejected, "titles_tried": len(titles),
                                          "requests": requests_made}, indent=1, ensure_ascii=False))
    print(f"{len(names)} names, {len(titles)} candidate titles, {requests_made} requests", file=sys.stderr)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
