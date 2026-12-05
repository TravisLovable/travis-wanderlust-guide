#!/usr/bin/env python3
"""Build src/data/countryCurrency.json: ISO country → the currency a traveler uses.

Source: Unicode CLDR supplemental currencyData (the dataset behind OS/browser
locale data). For each region we take currencies still in use (no end date,
legal tender); where several are current we take CLDR's first-listed (local)
one, except where US dollars dominate in practice (PA, ZW).

Usage:
  curl -o currencyData.json https://raw.githubusercontent.com/unicode-org/cldr-json/main/cldr-json/cldr-core/supplemental/currencyData.json
  python3 -I scripts/build-country-currency.py currencyData.json src/data/countryCurrency.json
"""
import json, sys
src, out = sys.argv[1:3]
regions = json.load(open(src))["supplemental"]["currencyData"]["region"]
PRACTICAL = {"PA": "USD", "ZW": "USD"}
table = {}
for cc, entries in sorted(regions.items()):
    if len(cc) != 2 or not cc.isalpha():
        continue
    active = [k for e in entries for k, v in e.items() if "_to" not in v and v.get("_tender", "true") != "false"]
    if active:
        table[cc] = PRACTICAL.get(cc, active[0])
json.dump({"_meta": {"source": "Unicode CLDR supplemental currencyData", "sourceUrl": "https://github.com/unicode-org/cldr-json", "build": "scripts/build-country-currency.py"}, "countries": table}, open(out, "w"), indent=0)
print(len(table), "countries")
