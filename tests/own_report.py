"""Offline contract tests for the signed-in role's match list and details."""
import asyncio
import json
import sys
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "KManager-Client" / "Reports"))
import probe as p

A, B = list(p.reporting.catalog["heroes"])[:2]


class FakeClient:
    def __init__(self):
        self.credential_pool = SimpleNamespace(credentials=[SimpleNamespace(role_id=1)])
        self.name = "Demo#1000"
        self.calls = 0

    async def get_own_card(self, *, credential):
        self.calls += 1
        assert credential.role_id == 1
        return dict(code=0, data=dict(name=self.name, customerToken="demo-viewer"))

    async def query_match_list(self, viewer, mode, page):
        assert viewer == "demo-viewer" and mode == "leisure"
        rows = [dict(matchId="unrelated", heroGuid=B)]
        for i in range(69 - 12*(page-1), max(0, 69 - 12*page), -1):
            rows.append(dict(matchId=str(i), beginTs=(1700000000+i)*1000,
                             heroGuid=A, matchRet=1 if i%2 else -1))
        return dict(code=0, data=rows)

    async def query_match_info(self, viewer, mid):
        assert viewer == "demo-viewer" and mid == "69"
        return dict(code=0, data=dict(matchId=mid, matchRet=1,
            teammateList=[{}]*5, enemyList=[{}]*5,
            heroList=[dict(heroId=A, userTimeSec=20), dict(heroId=B, useTimeSec=80)]))


async def check():
    async def forbidden():
        raise AssertionError("own matches must not call public search or its notice")
    p.notice = forbidden
    p.client = FakeClient()
    raw = dict(matches=[dict(matchId=str(i), beginTs=1700000000+i) for i in range(1,70)])
    report = p.reporting.digest(raw,p.short_date)
    row = dict(tag="demo#1000", credential=dict(role_id=1), reports={"quick":report})
    for page in range(1,7):
        reply = await p.match_page(row,"quick",page)
        assert "demo-viewer" not in json.dumps(reply)
        assert reply["more"] == (page < 6)
    assert all(m["played"] and m["outcome"] for m in report["matches"])
    detail = await p.details(row,"quick",0)
    assert [len(t) for t in detail["teams"]] == [5,5]
    assert [h["seconds"] for h in detail["heroes"]] == [80,20]
    assert p.client.calls == 1
    p.client.credential_pool.credentials[0].role_id = 2
    assert (await p.resolve_player(row))["stop"]
    p.client.credential_pool.credentials[0].role_id = 1
    row.pop("viewer")
    p.client.name = "Other#2000"
    assert (await p.resolve_player(row))["stop"] and "viewer" not in row
    print("PASS self-only resolution, 6 pages, scoreboard, swaps and role mismatch")


if __name__ == "__main__":
    asyncio.run(check())
