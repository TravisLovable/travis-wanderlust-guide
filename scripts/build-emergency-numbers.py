"""
Build src/data/emergencyNumbers.json — emergency numbers per country (ISO-3166 alpha-2).

Source: Wikipedia "List of emergency telephone numbers" (compiled from national
sources, with citations). The exact revision id is recorded in the JSON _meta so
every value is traceable.

Steps (run from a scratch directory):
  1. curl -s "https://en.wikipedia.org/w/api.php?action=parse&page=List_of_emergency_telephone_numbers&prop=wikitext&format=json&formatversion=2" \
       | python3 -c "import json,sys;open('page.wiki','w').write(json.load(sys.stdin)['parse']['wikitext'])"
  2. node -e '...Intl.DisplayNames region names → rc.json...' (country name → code table)
  3. python3 build-emergency-numbers.py <scratch dir>   → <scratch dir>/emergency.json
  4. Copy police/ambulance/fire per code into src/data/emergencyNumbers.json with _meta.

Re-run periodically and review the diff before committing.
"""
import json,re,sys,unicodedata
D=sys.argv[1]
wiki=open(D+"/page.wiki").read()
rc=json.load(open(D+"/rc.json"))
def norm(s): return re.sub(r"[^a-z]","",unicodedata.normalize("NFKD",s).encode("ascii","ignore").decode().lower())
names={}
for c in rc:
    for n in [c["name"]["common"],c["name"]["official"],*c.get("altSpellings",[])]: names.setdefault(norm(n),c["cca2"])
EXTRA={"republicofcongo":"CG","democraticrepublicofcongo":"CD","sainthelena":"SH","antiguaandbarbuda":"AG","saintbarthelemy":"BL","saintkittsandnevis":"KN","saintlucia":"LC","saintmartin":"MF","saintvincentandthegrenadines":"VC","trinidadandtobago":"TT","turksandcaicos":"TC","saintpierreandmiquelon":"PM","unitedstatesofamerica":"US","southgeorgiaandthesouthsandwichislands":"GS","peoplesrepublicofchina":"CN","republicofchina":"TW","bosniaandherzegovina":"BA","wallisandfutuna":"WF","ivorycoast":"CI","republicofthecongo":"CG","democraticrepublicofthecongo":"CD","eswatini":"SZ","capeverde":"CV","easttimor":"TL","thegambia":"GM","gambia":"GM","burma":"MM","myanmar":"MM","northkorea":"KP","southkorea":"KR","vaticancity":"VA","macau":"MO","czechrepublic":"CZ","turkey":"TR","unitedstates":"US","federatedstatesofmicronesia":"FM","micronesia":"FM","saotomeandprincipe":"ST","palestine":"PS","stateofpalestine":"PS","taiwan":"TW","hongkong":"HK","kosovo":"XK","bahamas":"BS","thebahamas":"BS","netherlands":"NL","unitedkingdom":"GB","russia":"RU","laos":"LA","syria":"SY","iran":"IR","vietnam":"VN","bolivia":"BO","venezuela":"VE","tanzania":"TZ","moldova":"MD","brunei":"BN","northmacedonia":"MK","sintmaarten":"SX","curacao":"CW","caribbeannetherlands":"BQ"}
names.update(EXTRA)
def nums(cell):
    b=re.findall(r"'''\s*([0-9][0-9 \-]*[0-9]|[0-9])\s*'''",cell)
    if not b: b=re.findall(r"\b(\d{2,4})\b",re.sub(r"<ref.*?(</ref>|/>)","",cell))
    return [x.strip() for x in b]
out={}; unmatched=[]
for row in re.split(r"\n\|-",wiki):
    m=re.search(r"\{\{\s*[Ff]lag(?:country)?\s*\|([^}|]+)",row)
    if not m: continue
    country=m.group(1).strip()
    lines=[l for l in row.split("\n") if l.startswith("|") and not l.startswith("|-") and not l.startswith("|}")]
    cells=[]
    for l in lines[1:]:
        span=1; mm=re.search(r'colspan\s*=\s*"?(\d)',l)
        if mm: span=int(mm.group(1))
        content=l[1:].split("|",1)[1] if re.match(r"\|\s*(style|align|colspan)",l) and "|" in l[1:] else l[1:]
        cells.extend([content]*span)
    if len(cells)<3: continue
    pol,amb,fire=(nums(cells[0]),nums(cells[1]),nums(cells[2]))
    raw=cells[3] if len(cells)>3 else ""
    raw=re.sub(r"<ref.*?(</ref>|/>)","",raw,flags=re.S)
    raw=re.sub(r"\[\[(?:[^|\]]*\|)?([^\]]*)\]\]",r"\1",raw)
    raw=re.sub(r"\{\{[^}]*\}\}|\{\{.*$|'''|''|<br\s*/?>|<[^>]+>"," ",raw)
    notes=re.sub(r"\s+"," ",raw).strip(" ;.")
    code=names.get(norm(country))
    if not code: unmatched.append(country); continue
    if not (pol or amb or fire): continue
    out[code]={"country":country,"police":pol,"ambulance":amb,"fire":fire,"notes":notes[:200] or None}
json.dump(out,open(D+"/emergency.json","w"),indent=1,ensure_ascii=False)
print(len(out),"countries; unmatched:",unmatched)
for k in ["KE","US","PT","IS","NP","WS","AE","CA","IT","MN","JP","AR","GB","IN","TH","MX"]: print(k,out.get(k))
