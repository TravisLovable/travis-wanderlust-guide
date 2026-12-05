"""
Build src/data/cdcHealth.json from CDC Travelers' Health destination pages
(https://wwwnc.cdc.gov/travel/destinations/list). CDC publishes no API, so this
reads the public pages and keeps only text that can be quoted verbatim:

  - yellowFever : CDC recommendation + "Country entry requirements" lines, verbatim
  - travelVaccines : disease names CDC lists in the Vaccines & Medicines table
                     (excluding routine/COVID/measles rows, which apply everywhere)
  - malaria        : first sentence of CDC's malaria recommendation, verbatim
  - url            : the CDC page, so every value is traceable

Usage:  python3 -I scripts/build-cdc-health.py <scratch_dir> <names.json> <out.json>
  names.json: {"Country Name": "CC", ...} (ISO-3166 alpha-2), e.g. from Intl.DisplayNames.
Re-run periodically; review the diff before committing.
"""
import html
import json
import re
import sys
import time
import unicodedata
import urllib.request
from concurrent.futures import ThreadPoolExecutor

BASE = "https://wwwnc.cdc.gov"
UA = {"User-Agent": "Mozilla/5.0 (Macintosh) TravisDataBuild/1.0"}
# Rows that apply to every destination (routine) or depend on activities, not place.
SKIP_ROWS = {"routine vaccines", "covid-19", "measles", "monkeypox", "mpox"}


def fetch(url: str) -> str:
    for attempt in range(3):
        try:
            req = urllib.request.Request(url, headers=UA)
            return urllib.request.urlopen(req, timeout=40).read().decode("utf-8", "ignore")
        except Exception:
            time.sleep(2 + attempt * 3)
    return ""


def clean(s: str) -> str:
    s = re.sub(r"<sup.*?</sup>", "", s, flags=re.S)
    s = html.unescape(re.sub(r"<[^>]+>", " ", s))
    return re.sub(r"\s+", " ", s).strip()


def norm(s: str) -> str:
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z]", "", s.replace("&", "and"))


def first_sentence(s: str) -> str:
    m = re.match(r"(.+?[.!?])(\s|$)", s)
    return (m.group(1) if m else s)[:280]


def parse(page: str) -> dict:
    out = {"travelVaccines": [], "malaria": None, "yellowFever": None}
    i = page.find('id="dest-vm-a"')
    if i < 0:
        return out
    table = page[i : page.find("</table>", i)]
    for row in re.findall(r"<tr.*?</tr>", table, flags=re.S)[1:]:
        d = re.search(r'class="clinician-disease".*?</td>', row, re.S)
        r = re.search(r'class="clinician-recomendations".*?</td>', row, re.S)
        if not d:
            continue
        name = clean(d.group(0).split(">", 1)[1])
        rec = clean(r.group(0).split(">", 1)[1]) if r else ""
        key = name.lower()
        if key == "malaria":
            out["malaria"] = first_sentence(rec) if rec else None
            continue
        if key == "yellow fever":
            rec_part = re.search(r"CDC recommendations:\s*(.+?)(?= Country entry requirements|$)", rec)
            entry_part = re.search(r"Country entry requirements:\s*(.+?)(?= Updated| See footnotes|$)", rec)
            entry = entry_part.group(1).strip() if entry_part else ""
            yf = {"cdcRecommendation": first_sentence(rec_part.group(1)) if rec_part else None,
                  "entryFromUS": None, "entryFromRiskCountries": None, "entryAll": None}
            m = re.search(r"Direct travel from (?:the )?United States:\s*(.+?)(?= Travel from|$)", entry)
            if m:
                yf["entryFromUS"] = m.group(1).strip()
            m = re.search(r"Travel from countries with risk[^:]*:\s*(.+)$", entry)
            if m:
                yf["entryFromRiskCountries"] = m.group(1).strip()
            if entry and not yf["entryFromUS"] and not yf["entryFromRiskCountries"]:
                yf["entryAll"] = entry
            out["yellowFever"] = yf
            if rec_part and not re.match(r"Vaccine is not recommended", rec_part.group(1)):
                out["travelVaccines"].append("Yellow fever")
            continue
        if re.search(r"(vaccin\w+ is generally not recommended|Vaccine is not recommended)", rec):
            continue
        if key in SKIP_ROWS:
            continue
        out["travelVaccines"].append(name)
    return out


def main() -> None:
    scratch, names_path, out_path = sys.argv[1], sys.argv[2], sys.argv[3]
    names = {norm(k): v for k, v in json.load(open(names_path)).items()}
    listing = fetch(f"{BASE}/travel/destinations/list")
    links = sorted(set(re.findall(r'href="(/travel/destinations/traveler/none/[a-z0-9-]+)"[^>]*>([^<]+)<', listing)))
    print(f"{len(links)} CDC destinations", file=sys.stderr)

    def work(link):
        path, label = link
        label = html.unescape(label).strip()
        page = fetch(BASE + path)
        time.sleep(0.5)
        return label, path, page

    result, unmatched, empty = {}, [], []
    with ThreadPoolExecutor(max_workers=4) as pool:
        for label, path, page in pool.map(work, links):
            code = names.get(norm(label)) or names.get(norm(re.sub(r"\(.*?\)", "", label)))
            if not code:
                unmatched.append(label)
                continue
            data = parse(page) if page else None
            if not data or (not data["travelVaccines"] and not data["malaria"]):
                empty.append(label)
                continue
            data["url"] = BASE + path
            data["name"] = label
            result[code] = data

    meta = {
        "source": "CDC Travelers' Health — destination pages",
        "sourceUrl": f"{BASE}/travel/destinations/list",
        "retrieved": time.strftime("%Y-%m-%d"),
        "build": "scripts/build-cdc-health.py",
    }
    json.dump({"_meta": meta, "countries": dict(sorted(result.items()))}, open(out_path, "w"), indent=1, ensure_ascii=False)
    print(f"{len(result)} countries written; unmatched={unmatched}; empty={empty}", file=sys.stderr)


if __name__ == "__main__":
    main()
