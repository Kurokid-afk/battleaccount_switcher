"""Local-only desktop host for the plugin's bundled page. No HTTP listener."""
import asyncio, json, logging, os, re, sys, types
from pathlib import Path
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parent
sys.path[:0] = [str(ROOT),str(ROOT / "Plugin"), str(ROOT / "Plugin" / "Overstats")]
logging.disable(logging.CRITICAL)
os.environ.pop("SSLKEYLOGFILE", None)
os.environ["OVERSTATS_ENABLE_DATABASE_WRITE"]="0"
import httpx

# Constrain the bundled HTTP clients, including redirects, to NetEase HTTPS.
async def netease_only(req):
    u = req.url
    if (u.scheme != "https" or u.port not in (None, 443)
            or not u.host.endswith((".163.com", ".126.com", ".yeah.net", ".netease.com", ".166.net"))):
        raise ValueError("domain blocked")

class LocalClient(httpx.AsyncClient):
    def __init__(self, **kw):
        kw["trust_env"] = False
        super().__init__(**kw)
        self.event_hooks["request"].insert(0, netease_only)
httpx.AsyncClient = LocalClient

# Host only the packaged plugin page API. No bot, messaging, or web server.
class LocalHost:
    def __init__(self):
        self.handlers = {}
        self.payload = {}
    def register_web_api(self, path, fn, methods, label):
        name = path.split("/", 2)[2]
        if name in ("dashen-auth/status", "dashen-auth/signer/wasm",
                    "dashen-auth/qr/start", "dashen-auth/qr/status",
                    "dashen-auth/qr/complete", "dashen-auth/qr/cancel"):
            self.handlers[name] = fn
    async def get_json(self, **kw):
        return self.payload

class Star:
    def __init__(self, context):
        self.context = context
    async def delete_kv_data(self, *args):
        pass

host = LocalHost()
def module(name, **items):
    mod = types.ModuleType(name)
    vars(mod).update(items)
    sys.modules[name] = mod

module("astrbot")
module("astrbot.api", AstrBotConfig=dict, logger=logging.getLogger("offline"))
module("astrbot.api.event", filter=SimpleNamespace(command=lambda *a: lambda fn: fn), AstrMessageEvent=object)
module("astrbot.api.star", Context=LocalHost, Star=Star, StarTools=object)
module("quart", request=host, jsonify=lambda obj: obj)

module("src", __path__=[str(ROOT / "Plugin" / "Overstats" / "src")])
module("src.db", __path__=[str(ROOT / "Plugin" / "Overstats" / "src" / "db")])
sys.stdin.reconfigure(encoding="utf-8-sig")
from config import config
config.ENABLE_DATABASE_WRITE = False
config.DASHEN_ACCOUNTS = [dict(name="disabled", role_id=1, token="disabled")]
from src.client.apiclient import dashen_api_client as client
client.clear_credentials()
from main import OWStatsPlugin

class TemporaryPlugin(OWStatsPlugin):
    # Keep the upstream plaintext credential file disabled.
    def _write_dashen_credential_file(self, *args):
        pass
    def _read_dashen_credential_file(self):
        return None

ROLES = {"tank":"重装", "dps":"输出", "healer":"支援", "damage":"输出", "support":"支援"}
TIERS = dict(bronze="青铜", silver="白银", gold="黄金", platinum="白金", diamond="钻石",
             master="大师", grandmaster="宗师", champion="英杰", emerald="翡翠", platium="白金", 铂金="白金")
def ranks(data):
    fields = {}
    for row in data.get("guideCountData") or []:
        role = ROLES.get(str(row.get("roleType")).strip().lower())
        rank = row.get("lastRankInfo") or {}
        name = str(rank.get("rank_name") or rank.get("rankName") or "").lower()
        sub = str(rank.get("rank_sub_tier") or rank.get("rankSubTier") or "")
        if role and (name in TIERS or name in TIERS.values()):
            fields[role] = TIERS.get(name, name) + (sub if sub in list("12345") else "")
    return " · ".join(r + fields[r] for r in ("重装","输出","支援") if r in fields)

def games(data):
    if not isinstance(data,list): raise ValueError()
    results = []
    seen = set()
    for row in data:
        mid = row.get("matchId")
        if not mid or mid in seen: continue
        seen.add(mid)
        results.append({"1":"胜","-1":"负","0":"平"}.get(str(row.get("matchRet")), "?"))
        if len(results) == 5: break
    if data and (not results or "?" in results): raise ValueError()
    return " ".join(results)

async def fetch(awaitable):
    try:
        obj = await asyncio.wait_for(awaitable, 16)
        code = obj.get("code")
        if code not in (0, "0") or obj.get("success") is False:
            return None, "接口拒绝" + (" ("+str(code)+")" if type(code) is int else "")
        if obj.get("data") is None: return None, "未返回数据"
        return obj["data"], ""
    except (TimeoutError, httpx.TimeoutException):
        return None, "查询超时"
    except httpx.HTTPStatusError as exc:
        return None, "HTTP " + str(exc.response.status_code)
    except httpx.HTTPError:
        return None, "网络错误"
    except Exception:
        return None, "查询失败"

async def check(tag, seen, api):
    out = dict(tag=tag, rank="—", matches="—", quick="—", state="未验证", ok=False)
    who, err = await fetch(api.search_bnet_account(tag))
    if err or not isinstance(who, dict):
        return dict(out, state="搜索无数据" if err == "未返回数据" else ("搜索"+(err or "格式不符")))
    uid = str(who.get("bnetId") or "")
    target = who.get("customerToken")
    if str(who.get("name")).strip().casefold() != tag.casefold() or not uid.isdigit() or not target:
        return dict(out, state="账号不匹配")
    if uid in seen or target in seen:
        return dict(out, state="重复账号")
    seen.update([uid, target])
    info, er = await fetch(api.query_count_info(target, "sport"))
    if isinstance(info, dict) and str(info.get("bnetId") or uid) != uid:
        return dict(out, state="段位账号不符")
    recent, em = await fetch(api.query_match_list(target, "sport", page=1))
    casual, eq = await fetch(api.query_match_list(target, "leisure", page=1))
    try:
        out["quick"] = eq or games(casual) or "暂无对局"
    except (TypeError, AttributeError, ValueError):
        out["quick"] = "格式不符"
    try:
        a = "" if er else ranks(info)
    except (TypeError, AttributeError, ValueError):
        a, er = "", "格式不符"
    try:
        b = "" if em else games(recent)
    except (TypeError, AttributeError, ValueError):
        b, em = "", "格式不符"
    return dict(out, rank=er or a or "暂无段位", matches=em or b or "暂无对局",
                ok=bool(a and b), state="查到两项" if a and b else ("未查全" if er or em else "缺少数据"))

def single():
    pool = client.credential_pool
    return pool is not None and len(pool.credentials) == 1

async def notice():
    # Read the public status file without any login, cookies, tags or player IDs.
    try:
        async with httpx.AsyncClient(timeout=5) as public:
            response = await public.get("https://s.166.net/config/ds_ow/ow_record_query_tool.json",
                                        headers={"Cache-Control":"no-cache"})
            response.raise_for_status()
            payload = response.json()
            if not isinstance(payload, dict) or "noticeMessage" not in payload: return "unknown"
            message = str(payload["noticeMessage"])
            if "搜索" in message and any(x in message for x in ("维护", "暂停", "不可用")):
                return "maintenance"
            return "no_notice"
    except Exception:
        return "unknown"

def short_date(value, with_time=False):
    from datetime import datetime, timezone, timedelta
    try:
        n = int(value)
        if n < 946684800: return ""
        if n > 99999999999: n /= 1000
        return datetime.fromtimestamp(n, timezone(timedelta(hours=8))).strftime(
            "%m/%d %H:%M" if with_time else "%m/%d")
    except (TypeError, ValueError, OverflowError, OSError):
        return ""

def summary_data(data):

    if not isinstance(data,dict): return dict(label="格式不符",ok=False)
    result = dict(label="无统计",ok=False,details=[])
    dates = data.get("dateRange") or {}
    if isinstance(dates,dict):
        a,b=short_date(dates.get("start")),short_date(dates.get("end"))
        if a and b: result["dates"]=a+"–"+b
    rows = data.get("matches")
    if isinstance(rows,list):
        for row in rows:
            if not isinstance(row,dict): continue
            nums=[row.get(k) for k in ("kill","assist","death")]
            when=short_date(row.get("beginTs"),True)
            if when and all(type(x) is int and x>=0 for x in nums):
                result["details"].append(when+"　"+" / ".join(str(x) for x in nums))
        result["details"]=sorted(result["details"],reverse=True)[:5]
    counts = data.get("overview")
    if isinstance(counts,dict):
        total,w,l,d=(counts.get(k) for k in ("matchSum","winSum","lossSum","drawSum"))
        if all(type(x) is int and x>=0 for x in (total,w,l,d)) and total==w+l+d:
            if total==0:
                result["label"]="暂无对局" if not result["details"] else "统计不一致"
            else:
                result.update(label=f"{w}胜 {l}负"+(f" {d}平" if d else ""),ok=True)
            return result
    if result["details"]: result.update(label="有对局，胜负未知",ok=True)
    return result

MODES = {"quick":("leisure","preset"), "ranked":("sport","preset"),
         "openQuick":("leisure","open"), "openRanked":("sport","open")}

async def own_report(key):
    if not single() or key not in MODES: raise ValueError()
    pool = client.credential_pool
    mode,queue=MODES[key]
    data,error = await fetch(client.get_share_report(credential=pool.credentials[0],
                            game_mode=mode, role_type=queue, time_type="sevenDays"))
    if pool is not client.credential_pool: raise ValueError()
    if error: return dict(ok=False,label=error)
    result=summary_data(data)
    result.update(reporting.digest(data,short_date))
    if isinstance(data,dict) and isinstance(data.get("matches"),list) and len(data["matches"])==len(result["matches"]):
        result["_counts"]=history.top_counts(data)
    counts=data.get("overview") if isinstance(data,dict) else None
    if isinstance(counts,dict):
        totals=[counts.get(k) for k in ("winSum","lossSum","drawSum")]
        if all(type(n) is int and n>=0 for n in totals) and sum(totals)==counts.get("matchSum"):
            result["totals"]=totals
            if not any(totals) and data.get("matches") is None:
                result["_counts"]={}
    user=data.get("user") if isinstance(data,dict) else None
    name=user.get("name") if isinstance(user,dict) else None
    if isinstance(name,str): result["name"]=name.strip()[:60]
    return result

from store import Store
import reporting
import history
AUTH_ROOT=Path(os.environ.get("KM_REPORT_STORAGE") or ROOT/"private")

class Accounts:
    def __init__(self):
        self.vault=Store(AUTH_ROOT)
        self.history=history.History(AUTH_ROOT)
        self.rows={}
        self.serial=0
        for stored in self.vault.read():
            try:
                cred=TemporaryPlugin._normalize_dashen_credential(stored["role_id"],stored["token"],
                                                       updated_at=stored.get("updated_at"))
                self.add(cred,True)
            except Exception:
                self.vault.broken=True

    def add(self,cred,saved=False):
        role=cred["role_id"]
        for idx,row in self.rows.items():
            if row["credential"]["role_id"]==role:
                self.rows[idx]=dict(credential=cred,remember=row["remember"],reports={},tag="")
                return idx
        self.serial+=1
        self.rows[self.serial]=dict(credential=cred,remember=saved,reports={},tag="")
        return self.serial

    def save(self,slot,enabled):
        row=self.rows[slot]
        before=row["remember"]
        row["remember"]=enabled
        try: self.vault.write([r["credential"] for r in self.rows.values() if r["remember"]])
        except Exception:
            row["remember"]=before
            raise
        if not enabled:
            self.history.forget(row)

    def select(self,slot,plugin):
        row=self.rows[slot]
        plugin._dashen_credential=row["credential"]
        plugin._apply_dashen_credential()
        if not single() or client.credential_pool.credentials[0].role_id!=row["credential"]["role_id"]:
            raise ValueError()
        return row

    def list(self):
        return dict(accounts=[dict(slot=idx,remember=r["remember"],
                          suffix=str(r["credential"]["role_id"])[-4:]) for idx,r in self.rows.items()],
                    broken=self.vault.broken)

async def resolve_player(row):
    if not single() or client.credential_pool.credentials[0].role_id!=row["credential"]["role_id"]:
        return dict(error="当前授权角色不匹配。",stop=True)
    if row.get("viewer"): return
    pool=client.credential_pool
    who,err=await fetch(client.get_own_card(credential=pool.credentials[0]))
    if err or not isinstance(who,dict):
        return dict(error="本人资料暂不可用 · "+(err or "格式不符"))
    name=str(who.get("name") or "").strip()
    if pool is not client.credential_pool or (row["tag"] and name.casefold()!=row["tag"].casefold()):
        return dict(error="本人资料与战报不匹配，已停止加载。",stop=True)
    viewer=who.get("customerToken")
    if not isinstance(viewer,str) or not viewer.strip():
        return dict(error="本人资料未提供对局查询信息。")
    row["viewer"]=viewer

async def match_page(row,mode,page):
    report=row["reports"].get(mode)
    if mode not in MODES or not report or type(page)!=int or not 1<=page<=40: raise ValueError()
    matches=report["matches"]
    if not any(m["mid"] for m in matches): return dict(error="战报未提供对局编号。",stop=True)
    failure=await resolve_player(row)
    if failure: return failure
    data,err=await fetch(client.query_match_list(row["viewer"], MODES[mode][0],page=page))
    if err:
        row.pop("viewer",None)
        return dict(error="英雄查询失败 · "+err)
    if not isinstance(data,list): return dict(error="对局列表格式不符。")
    updates=reporting.enrich(matches,data)
    stamps=[reporting.val(m.get("beginTs")) for m in data if isinstance(m,dict)]
    times=[n*1000 if n<10**11 else n for n in stamps if n]
    earliest=min((m["ts"] for m in matches if m["ts"]),default=0)
    more=bool(data) and page<40 and any(reporting.needs_details(m) for m in matches)
    if times and earliest and min(times)<earliest-180000: more=False
    return dict(updates=updates,more=more)

async def details(row,mode,index):
    report=row["reports"].get(mode)
    if not report or type(index)!=int or not 0<=index<len(report["matches"]): raise ValueError()
    match=report["matches"][index]
    if not match["mid"]: return dict(error="这场未返回对局编号。")
    failure=await resolve_player(row)
    if failure: return failure
    data,err=await fetch(client.query_match_info(row["viewer"],match["mid"]))
    if err:
        row.pop("viewer",None)
        return dict(error="单局详情"+err)
    try:
        info=reporting.board(data,match["mid"],match["ts"])
        if info.get("heroes"):
            match["played"]=info["heroes"]
            match.pop("estimatedHeroes",None)
        if info.get("outcome"):
            match["outcome"]=reporting.outcome(data)
            match.pop("estimatedResult",None)
        if info.get("map") and info["map"]!="未知地图":
            match["map"]=info["map"]
        return info
    except (ValueError,TypeError,AttributeError):
        return dict(error="返回的对局或格式不匹配，已保留个人数据。")

async def serve():
    plugin=TemporaryPlugin(host,{})
    book=Accounts()
    slot=selected=None
    seen=set()
    remaining=[]
    for line in sys.stdin:
        seq=0
        req={}
        try:
            msg=json.loads(line)
            if not isinstance(msg,dict): raise ValueError()
            req=msg
            seq=req["id"]
            route=req["path"]
            body=host.payload=req.get("body") or {}
            key=body.get("slot",slot)
            if route=="inventory":
                value=book.list()
            elif route=="notice":
                value=await asyncio.wait_for(notice(),7)
            elif route=="remember":
                if type(body.get("enabled")) is not bool: raise ValueError()
                book.save(key,body["enabled"])
                value=book.list()
            elif route in ("forget","clear"):
                if route=="clear":
                    book.vault.write([],reset=True)
                    book.history.forget()
                    book.rows.clear()
                else:
                    if book.rows[key]["remember"]: book.save(key,False)
                    else: book.history.forget(book.rows[key])
                    del book.rows[key]
                client.clear_credentials()
                plugin._dashen_credential=None
                selected=slot=None
                remaining.clear()
                seen.clear()
                value=book.list()
            elif route in ("own","details","match-page"):
                row=book.select(key,plugin)
                slot=key
                mode=body["mode"]
                if route=="match-page":
                    value=await match_page(row,mode,body["page"])
                    book.history.confirm(row,mode)
                elif route=="details":
                    value=await details(row,mode,body["index"])
                    book.history.confirm(row,mode)
                else:
                    automatic=body.get("automatic") is True
                    try:
                        value=await asyncio.wait_for(own_report(mode),7) if automatic else await own_report(mode)
                    except TimeoutError:
                        value=dict(ok=False,label="查询超时")
                    name=value.get("name","")
                    if name and "#" in name:
                        if row["tag"] and name.casefold()!=row["tag"].casefold():
                            row.pop("viewer",None)
                            row["reports"].clear()
                            book.history.forget(row)
                        row["tag"]=name
                    value["slot"]=key
                    if value.get("matches") is not None:
                        counts=value.pop("_counts",None)
                        if counts is not None:
                            book.history.update(row,mode,value,counts)
                        if automatic and value==row["reports"].get(mode):
                            value=dict(slot=key,unchanged=True)
                        else:
                            row["reports"][mode]=value
            elif route=="another":
                selected=slot=None
                remaining.clear()
                seen.clear()
                client.clear_credentials()
                await plugin.client.aclose()
                plugin=TemporaryPlugin(host,{})
                value=True
            elif route=="start":
                tags=body["tags"]
                if len(tags)!=4 or len(set(t.casefold() for t in tags))!=4 or not all(
                        re.fullmatch(r"[^\s#]{1,32}#[0-9]{3,12}",t) for t in tags): raise ValueError()
                book.select(key,plugin)
                selected=client.credential_pool
                remaining=list(tags)
                seen.clear()
                value=True
            elif route=="next":
                if not single() or selected is not client.credential_pool or not remaining: raise ValueError()
                value=await check(remaining.pop(0),seen,client)
            else:
                if single() and route!="dashen-auth/status": raise ValueError()
                response=await host.handlers[route]()
                if response.get("status")!="ok": raise RuntimeError()
                value=response["data"]
                if route=="dashen-auth/qr/complete":
                    if not single(): raise ValueError()
                    slot=book.add(plugin._dashen_credential)
                    value["slot"]=slot
                    remember=req.get("remember") is True
                    if remember or book.rows[slot]["remember"]:
                        try: book.save(slot,remember)
                        except (OSError,ValueError): value["saveFailed"]=True
                    value["remember"]=book.rows[slot]["remember"]
            answer=dict(status="ok",data=value)
        except Exception:
            msg="请重新扫码，或稍后再试。" if str(req.get("path","")).startswith("dashen-auth") else "操作未完成，请检查授权后再试。"
            if req.get("path") in ("clear","remember","forget"):
                msg="本机授权文件无法更新，请关闭其他测试窗口后重试。"
            answer=dict(status="error",message=msg)
        finally:
            host.payload={}
        print(json.dumps(dict(id=seq,reply=answer),ensure_ascii=True),flush=True)
    client.clear_credentials()
    await plugin.client.aclose()
    await client.aclose()

if __name__=="__main__":
    asyncio.run(serve())
