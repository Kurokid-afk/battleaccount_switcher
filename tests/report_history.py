"""Offline checks using synthetic seven-day reports only."""
from pathlib import Path
import tempfile
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "KManager-Client" / "Reports"))
import history
import reporting

A, B, C, D = list(reporting.catalog["heroes"])[:4]


def report(totals, ids):
    rows = [dict(matchId=str(i), beginTs=1700000000+i) for i in ids]
    return dict(totals=totals, **reporting.digest(dict(matches=rows), lambda *_: "demo"))


def newest(r):
    return r["matches"][0]


def checks():
    base = history.compare(None, report([1,1,0], [1,2]), {A:1,B:1})
    for totals, result in [([2,1,0],"胜"), ([1,2,0],"负"), ([1,1,1],"平")]:
        r = report(totals, [1,2,3])
        state = history.compare(base, r, {A:2,B:2})
        m = newest(r)
        assert m["estimatedResult"] and m["outcome"] == result
        assert m["estimatedHeroes"] and len(m["played"]) == 2
        assert not r["matches"][1]["outcome"] and not r["matches"][1]["played"]
        again = report(totals, [1,2,3])
        history.compare(state, again, {A:2,B:2})
        assert newest(again)["outcome"] == result and newest(again)["estimatedHeroes"]
    for ids, totals in [([1,2,3,4],[2,2,0]), ([2,3,4],[1,2,0]), ([1,2,3],[3,1,0]),
                        ([1,2,3],[3,0,0]), ([1,2,0],[1,2,0])]:
        r = report(totals, ids)
        history.compare(base, r, {A:2,B:1})
        assert not newest(r)["played"]
        if totals != [3,0,0]:
            assert not newest(r)["outcome"]
    r = report([3,1,0], [1,2,3,4])
    history.compare(base, r, {A:2,B:1})
    assert [m["outcome"] for m in r["matches"]] == ["胜","胜","",""]
    assert not newest(r)["played"]
    top = history.compare(None, report([1,2,0],[1,2,3]), {A:1,B:1,C:1})
    r = report([2,2,0],[1,2,3,4])
    history.compare(top,r,{A:1,B:1,D:1})
    assert not newest(r)["played"]
    assert not history.top_counts(dict(heroTop3=[dict(heroGuid=A,winRate="98%")]))
    assert reporting.outcome(dict(matchRet="-1")) == "负"
    assert reporting.outcome(dict(matchRet="0")) == "平"
    assert not reporting.outcome(dict(matchRet=False))
    assert reporting.board(dict(matchRet="1"),"1",0)["outcome"] == "胜利"

    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        vault = history.History(root)
        row = dict(credential=dict(role_id="fake1"),remember=False,reports={})
        vault.update(row,"quick",report([1,1,0],[1,2]),{A:1,B:1})
        assert not vault.file.path.exists()
        row["remember"] = True
        r = report([2,1,0],[1,2,3])
        row["reports"]["quick"] = r
        vault.update(row,"quick",r,{A:2,B:1})
        assert newest(r)["estimatedResult"] and vault.file.path.exists()
        vault = history.History(root)
        for other,mode in [(row,"ranked"),(dict(row,credential=dict(role_id="fake2")),"quick")]:
            other_report = report([2,1,0],[1,2,3])
            vault.update(other,mode,other_report,{A:2,B:1})
            assert not newest(other_report)["outcome"]
        r = report([2,1,0],[1,2,3])
        row["reports"]["quick"] = r
        vault.update(row,"quick",r,{A:2,B:1})
        assert reporting.needs_details(newest(r)) and newest(r)["estimatedHeroes"]
        updates = reporting.enrich(r["matches"], [dict(matchId="3",matchRet="-1",heroGuid=B)])
        assert not updates[0]["estimatedResult"] and not updates[0]["estimatedHeroes"]
        assert not reporting.needs_details(newest(r))
        vault.confirm(row,"quick")
        vault = history.History(root)
        r = report([2,1,0],[1,2,3])
        vault.update(row,"quick",r,{A:2,B:1})
        assert newest(r)["outcome"] == "负" and newest(r)["played"][0]["name"] == reporting.hero(B)["name"]
        assert not newest(r).get("estimatedResult")
        # A confirmed result with no preceding estimate also survives restart.
        map_id = next(iter(reporting.catalog["maps"]))
        reporting.enrich(r["matches"], [dict(matchId="1", matchRet=1, heroGuid=A, mapGuid=map_id)])
        row["reports"]["quick"] = r
        vault.confirm(row,"quick")
        vault = history.History(root)
        r = report([2,1,0],[1,2,3])
        vault.update(row,"quick",r,{A:2,B:1})
        first = r["matches"][-1]
        assert first["outcome"] == "胜" and first["map"] and first["played"]
        assert not first.get("estimatedResult") and not first.get("estimatedHeroes")
        assert vault.forget(row)
        assert all(not k.startswith(vault.prefix(row)) for k in history.History(root).current)
        assert vault.forget() and not vault.file.path.exists()
    print("PASS results, hero deltas, rollover, missing data, cache isolation, confirmation and removal")


if __name__ == "__main__":
    checks()
