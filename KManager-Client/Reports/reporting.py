"""Only fields used by the UI are allowed out of the local client."""
import json
import re
from pathlib import Path
from urllib.parse import urlsplit

catalog=json.loads(Path(__file__).with_name("catalog.json").read_text(encoding="utf-8-sig"))
CDNS={"img.166.net","ld5picproxy.ds.163.com","d15f34w2p8l1cc.cloudfront.net",
      "ld5.res.netease.com","cc.fp.ps.netease.com","club-img.dn.netease.com"}

def icon(url):
    if not isinstance(url,str) or len(url)>1200: return ""
    try:
        p=urlsplit(url)
        if p.scheme=="https" and p.netloc in CDNS and re.fullmatch(r"/[a-zA-Z0-9_./%~@+=-]+",p.path):
            return "https://"+p.netloc+p.path
    except ValueError: pass
    return ""

def val(n):
    return round(n) if type(n) in (int,float) and 0<=n<=10**14 else None

def outcome(row):
    return {"1":"胜","-1":"负","0":"平"}.get(str(row.get("matchRet")),"")

def needs_details(m):
    return m["mid"] and (not m["played"] or not m["outcome"] or
                         m.get("estimatedHeroes") or m.get("estimatedResult"))

def hero(key,alt=""):
    obj=catalog["heroes"].get(str(key),{})
    remote=icon((obj.get("icon") or "").strip()) or icon(alt)
    local="heroes/"+str(key)+".png" if obj and str(key).isdigit() else ""
    return dict(name=obj.get("name","未知英雄"),icon=local or remote,remote=remote if local else "")

def lineup(row):
    """Only use per-match fields. Weekly leaders cannot identify a match."""
    entries=row.get("heroList")
    result={}
    for h in (entries[:40] if isinstance(entries,list) else []):
        if isinstance(h,(int,str)): h={"heroId":h}
        if not isinstance(h,dict): continue
        key=h.get("heroId") or h.get("heroGuid") or h.get("id")
        if not key: continue
        used=hero(key,h.get("heroIcon"))
        if used["name"]=="未知英雄" and not used["icon"]: continue
        result[str(key)]=dict(**used,seconds=val(h.get("userTimeSec",h.get("useTimeSec"))))
    key=row.get("heroGuid") or row.get("heroId")
    if not result and (key or row.get("heroIcon")):
        used=hero(key,row.get("heroIcon"))
        if used["name"]!="未知英雄" or used["icon"]:
            result[str(key)]=dict(**used,seconds=None)
    return sorted(result.values(),key=lambda h:h["seconds"] or 0,reverse=True)

def enrich(matches,rows):
    if not isinstance(rows,list): raise ValueError()
    targets={m["mid"]:m for m in matches if m["mid"]}
    updates=[]
    for raw in rows:
        if not isinstance(raw,dict): continue
        mid=str(raw.get("matchId") or "")
        match=targets.get(mid)
        if not match: continue
        start=val(raw.get("beginTs"))
        if start and match["ts"] and abs((start*1000 if start<10**11 else start)-match["ts"])>180000: continue
        picked=lineup(raw)
        if picked and (match.get("estimatedHeroes") or len(picked)>len(match["played"])):
            match["played"]=picked
            match.pop("estimatedHeroes",None)
        if outcome(raw):
            match["outcome"]=outcome(raw)
            match.pop("estimatedResult",None)
        level=catalog["maps"].get(str(raw.get("mapGuid")),{})
        match["map"]=level.get("name") or match.get("map","")
        updates.append(dict(mid=mid,played=match["played"],outcome=match["outcome"],map=match["map"],
                            estimatedHeroes=bool(match.get("estimatedHeroes")),
                            estimatedResult=bool(match.get("estimatedResult"))))
    return updates

def digest(data,date):
    result=dict(matches=[],heroes=[],avatar="")
    if not isinstance(data,dict): return result
    user=data.get("user")
    if isinstance(user,dict): result["avatar"]=icon(user.get("icon"))
    top=data.get("heroTop3")
    if isinstance(top,list):
        for h in top[:3]:
            if not isinstance(h,dict) or not h.get("heroGuid"): continue
            rate=str(h.get("winRate") or "")
            result["heroes"].append(dict(**hero(h["heroGuid"]),games=val(h.get("matchSum")),
                  rate=rate if re.fullmatch(r"\d+(?:\.\d+)?%",rate) else ""))
    rows=data.get("matches")
    if not isinstance(rows,list): return result
    seen=set()
    for r in rows:
        if not isinstance(r,dict): continue
        mid=str(r.get("matchId") or "")
        if not re.fullmatch(r"[a-zA-Z0-9_-]{1,100}",mid): mid=""
        if mid and mid in seen: continue
        if mid: seen.add(mid)
        when=val(r.get("beginTs")) or 0
        result["matches"].append(dict(mid=mid,ts=when if when>10**11 else when*1000,
             time=date(when,True) or "未知时间",stats=[val(r.get(k)) for k in ("kill","assist","death")],
             outcome=outcome(r),
             played=lineup(r),map=catalog["maps"].get(str(r.get("mapGuid")),{}).get("name","")))
    result["matches"].sort(key=lambda r:r["ts"],reverse=True)
    return result

def player(item):
    perks=[]
    for perk in (item.get("perks") or [])[:10]:
        if not isinstance(perk,dict):continue
        title=catalog["perks"].get(str(perk.get("guid")))
        if title: perks.append(title)
    return dict(name=str(item.get("name") or "匿名玩家")[:50],hero=hero(item.get("heroGuid"),item.get("heroIcon")),
        perks=perks,stats=[val(item.get(k)) for k in ("kill","assist","death","heroDamage","cure","resistDamage")])

def board(data,mid,ts):
    if not isinstance(data,dict): raise ValueError()
    if data.get("matchId") and str(data["matchId"])!=mid: raise ValueError()
    start=val(data.get("startTime"))
    if start and ts and abs((start*1000 if start<10**11 else start)-ts)>180000: raise ValueError()
    teams=[]; bans=[]
    for key in ("teammateList","enemyList"):
        group=data.get(key)
        teams.append([player(x) for x in group[:24] if isinstance(x,dict)] if isinstance(group,list) else [])
    used=lineup(data)
    if not any(teams) and not used and not outcome(data): return dict(error="未返回本场英雄与双方记分板。")
    for key in ("teamBanHeroGuids","enemyBanHeroGuids"):
        bans.append([hero(x)["name"] for x in (data.get(key) or [])[:12]])
    level=catalog["maps"].get(str(data.get("mapGuid")),{})
    return dict(teams=teams,bans=bans,heroes=used,map=level.get("name","未知地图"),
        mode=level.get("mode",""),seconds=val(data.get("gameTimeSec")),
        score=[val(data.get("teamScore")),val(data.get("opponentScore"))],
        outcome={"胜":"胜利","负":"战败","平":"平局"}.get(outcome(data),""))
