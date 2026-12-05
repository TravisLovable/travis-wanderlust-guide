#!/usr/bin/env python3
"""Build src/data/powerPlugs.json from Wikipedia's "Mains electricity by country".

Wikipedia's table cites IEC TR 60083 / IEC World Plugs (the official source,
which blocks automated access). We pin a specific revision so the data is
traceable and reproducible, exactly like emergencyNumbers.json.

Usage:
  1. Download the page wikitext (API JSON) to a scratch dir:
     curl -A "TravisDataBuild/1.0" -o raw.json \
       "https://en.wikipedia.org/w/api.php?action=parse&page=Mains_electricity_by_country&prop=wikitext|revid&format=json&formatversion=2"
  2. python3 -I scripts/build-power-plugs.py raw.json names.json out.json
     where names.json maps English country names → ISO alpha-2 (generated with
     Intl.DisplayNames, see emergency numbers build) and out.json is written.
"""
import json
import re
import sys

raw_path, names_path, out_path = sys.argv[1:4]
page = json.load(open(raw_path))["parse"]
text = page["wikitext"]
revid = page["revid"]
names = {k.lower(): v for k, v in json.load(open(names_path)).items()}

ALIASES = {
    "united states": "US", "united kingdom": "GB", "czech republic": "CZ", "ivory coast": "CI",
    "côte d'ivoire": "CI", "east timor": "TL", "timor-leste": "TL", "democratic republic of the congo": "CD",
    "republic of the congo": "CG", "congo": "CG", "the gambia": "GM", "gambia": "GM", "the bahamas": "BS",
    "bahamas": "BS", "burma": "MM", "myanmar": "MM", "north korea": "KP", "south korea": "KR",
    "russia": "RU", "turkey": "TR", "türkiye": "TR", "vatican city": "VA", "eswatini": "SZ",
    "swaziland": "SZ", "cape verde": "CV", "federated states of micronesia": "FM", "micronesia": "FM",
    "macau": "MO", "hong kong": "HK", "palestine": "PS", "state of palestine": "PS", "taiwan": "TW",
    "laos": "LA", "vietnam": "VN", "syria": "SY", "iran": "IR", "brunei": "BN", "moldova": "MD",
    "bolivia": "BO", "venezuela": "VE", "tanzania": "TZ", "kosovo": "XK", "north macedonia": "MK",
    "são tomé and príncipe": "ST", "sao tome and principe": "ST", "saint kitts and nevis": "KN",
    "saint lucia": "LC", "saint vincent and the grenadines": "VC", "curaçao": "CW", "sint maarten": "SX",
    "united states virgin islands": "VI", "us virgin islands": "VI", "bonaire": "BQ", "saba": "BQ", "sint eustatius": "BQ",
    "saint helena, ascension and tristan da cunha": "SH", "british virgin islands": "VG", "falkland islands": "FK",
}


def code_for(name: str):
    n = name.strip().lower()
    if n.startswith("congo, democratic"):
        return "CD"
    if n.startswith("congo, republic"):
        return "CG"
    # Intl/CLDR spells many names with "&" ("Antigua & Barbuda").
    return ALIASES.get(n) or names.get(n) or names.get(n.replace(" and ", " & ")) or names.get(n.replace("saint ", "st. "))


def strip(cell: str) -> str:
    cell = re.sub(r"<ref[^>]*/>", "", cell)
    cell = re.sub(r"<ref.*?</ref>", "", cell, flags=re.S)
    cell = re.sub(r"\{\{(efn|sfn|refn|cn|citation needed)[^{}]*\}\}", "", cell, flags=re.I)
    return cell


table_start = text.index("{|")
table_end = text.index("\n|}", table_start)
rows = text[table_start:table_end].split("\n|-")[1:]

out = {}
unmatched = []
for row in rows:
    lines = [l for l in row.split("\n") if l.startswith("|") and not l.startswith("|-") and not l.startswith("|}")]
    if len(lines) < 5:
        continue
    cells = [strip(l[1:]).strip() for l in lines]
    m = re.search(r"\{\{flag(?:country)?\|([^|}]+)", cells[0]) or re.search(r"\[\[(?:[^|\]]*\|)?([^\]]+)\]\]", cells[0])
    if not m:
        continue
    name = m.group(1).strip()
    cc = code_for(name)
    if not cc:
        unmatched.append(name)
        continue
    plugs = sorted(set(re.findall(r"\b([A-O])\b", re.sub(r"\[\[[^\]]*\]\]|\{\{[^}]*\}\}", lambda x: x.group(0) if len(x.group(0)) < 4 else " ", cells[1]))))
    volts = [int(v) for v in re.findall(r"(\d{3})\s*V", cells[3])] or [int(v) for v in re.findall(r"\b(1\d\d|2\d\d)\b", cells[3])]
    hz = sorted({int(h) for h in re.findall(r"\b(50|60)\b", cells[4])})
    if not plugs or not volts:
        continue
    out[cc] = {"plugTypes": plugs, "voltage": volts[0], "frequency": hz[0] if len(hz) == 1 else ("50/60" if hz else None)}

json.dump(
    {
        "_meta": {
            "source": "Wikipedia – Mains electricity by country (cites IEC World Plugs / IEC TR 60083)",
            "sourceUrl": f"https://en.wikipedia.org/w/index.php?title=Mains_electricity_by_country&oldid={revid}",
            "build": "scripts/build-power-plugs.py",
        },
        "countries": dict(sorted(out.items())),
    },
    open(out_path, "w"),
    ensure_ascii=False,
    indent=1,
)
print(f"{len(out)} countries written; unmatched names: {unmatched}")
