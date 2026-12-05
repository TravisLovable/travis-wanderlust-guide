"""Build src/data/otcIngredients.json: US OTC brand -> active ingredient via the RxNorm API (NLM).
Run: python3 build-otc-ingredients.py  (writes rxnorm_out.json; then map into src/data/otcIngredients.json).
acetaminophen -> paracetamol is the WHO INN; no other listed ingredient differs."""
import json,urllib.request,urllib.parse
B="https://rxnav.nlm.nih.gov/REST"
def get(path):
    return json.load(urllib.request.urlopen(B+path,timeout=30))
brands=["Tylenol","Advil","Aleve","Benadryl","Zyrtec","Claritin","Sudafed","Pepto-Bismol","Imodium","Dramamine","Tums","Mucinex"]
out={}
for b in brands:
    ids=get("/rxcui.json?"+urllib.parse.urlencode({"name":b,"search":0})).get("idGroup",{}).get("rxnormId",[])
    if not ids: print("NO RXCUI",b); continue
    rel=get(f"/rxcui/{ids[0]}/related.json?tty=IN")
    ins=[c["name"] for g in rel["relatedGroup"].get("conceptGroup",[]) for c in g.get("conceptProperties",[]) or []]
    tty=get(f"/rxcui/{ids[0]}/properties.json")["properties"]["tty"]
    out[b]={"rxcui":ids[0],"tty":tty,"ingredients":ins}
    print(b,ids[0],tty,ins)
json.dump(out,open("rxnorm_out.json","w"),indent=1)
