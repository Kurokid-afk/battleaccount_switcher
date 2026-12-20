"""Compare complete seven-day reports. Never infer a pick from win rate."""
import hashlib
from copy import deepcopy
from reporting import catalog, hero
from store import Store

RESULTS = ("胜", "负", "平")


def top_counts(data):
    counts = {}
    top = data.get("heroTop3")
    for h in top[:3] if isinstance(top, list) else []:
        if not isinstance(h, dict):
            continue
        key, games = str(h.get("heroGuid")), h.get("matchSum")
        if key in catalog["heroes"] and type(games) is int and games >= 0:
            counts[key] = games
    return counts


def assign_results(matches, totals, guesses):
    # A batch is unambiguous only if every unreported result is identical.
    remaining = list(totals)
    unknown = []
    for key, m in matches.items():
        if m["outcome"]:
            remaining[RESULTS.index(m["outcome"])] -= 1
        else:
            unknown.append(key)
    if unknown and min(remaining) >= 0 and max(remaining) == len(unknown) == sum(remaining):
        result = RESULTS[remaining.index(len(unknown))]
        for key in unknown:
            guesses.setdefault(key, {})["result"] = result


def compare(previous, report, counts):
    totals = report.get("totals")
    rows = report["matches"]
    if totals is None or sum(totals) != len(rows):
        return None
    matches = {}
    for m in rows:
        # Some responses only supply a start time. Reject ambiguous timestamps.
        if not m["ts"]:
            return None
        key = str(m["ts"]) + "/" + m["mid"]
        if key in matches:
            return None
        matches[key] = m
    old = set(previous["keys"]) if previous else set()
    guesses = {k: dict(v) for k, v in previous["guesses"].items()
               if k in matches} if previous else {}
    if previous and old == matches.keys() and previous["totals"] != totals:
        # Server-side corrections without new matches invalidate prior deltas.
        for g in guesses.values():
            g.pop("result", None)
    for key, g in guesses.items():
        m = matches[key]
        if not m["outcome"] and g.get("confirmed"):
            m["outcome"] = g["confirmed"]
        if not m["played"] and g.get("lineup"):
            m["played"] = g["lineup"]
        if not m["map"] and g.get("map"):
            m["map"] = g["map"]
    fresh = {k:m for k,m in matches.items() if k not in old}
    # Old matches leaving the window, backfills and simultaneous counter
    # corrections invalidate the delta. Never guess from a net change alone.
    if previous and old <= matches.keys() and fresh and (
            not old or min(m["ts"] for m in fresh.values()) > max(matches[k]["ts"] for k in old)):
        delta = [a-b for a,b in zip(totals, previous["totals"])]
        if min(delta) >= 0 and sum(delta) == len(fresh):
            assign_results(fresh, delta, guesses)
            if len(fresh) == 1:
                key, m = next(iter(fresh.items()))
                before = previous["counts"]
                # Newly ranked heroes may already have had games outside Top 3.
                changes = {h:n-before.get(h,0) for h,n in counts.items()
                           if h in before or not old or 0 < len(before) < 3}
                if not m["played"] and all(n in (0,1) for n in changes.values()):
                    picks = [h for h,n in changes.items() if n == 1]
                    if picks:
                        guesses.setdefault(key, {})["picks"] = picks
    assign_results(matches, totals, guesses)
    for key, g in guesses.items():
        m = matches[key]
        if m["outcome"]:
            g.pop("result", None)
            g["confirmed"] = m["outcome"]
        elif g.get("result"):
            m.update(outcome=g["result"], estimatedResult=True)
        if m["played"]:
            g.pop("picks", None)
            g["lineup"] = m["played"]
        elif g.get("picks"):
            m.update(played=[dict(**hero(h), seconds=None) for h in g["picks"]], estimatedHeroes=True)
    return dict(keys=list(matches), totals=totals, counts=counts,
                guesses={k:v for k,v in guesses.items() if v})


class History:
    def __init__(self, root):
        # Separate from authorization storage. No credentials or BattleTags.
        self.file = Store(root / "history")
        self.saved = dict(self.file.read())
        self.current = deepcopy(self.saved)

    @staticmethod
    def prefix(row):
        role = str(row["credential"]["role_id"])
        return hashlib.sha256(role.encode()).hexdigest() + "/"

    def flush(self, reset=False):
        try:
            self.file.write(list(self.saved.items()), reset=reset)
        except (OSError, ValueError):
            # An unavailable cache must not prevent viewing a report.
            return False
        return True

    def update(self, row, mode, report, counts):
        key = self.prefix(row) + mode
        state = compare(self.current.get(key), report, counts)
        if state is None:
            return
        self.current[key] = state
        self.persist(row, key, state, report)

    def confirm(self, row, mode):
        key = self.prefix(row) + mode
        state = self.current.get(key)
        if not state:
            return
        report = row["reports"][mode]
        valid = set(state["keys"])
        for m in report["matches"]:
            match_key = str(m["ts"]) + "/" + m["mid"]
            if not m["mid"] or match_key not in valid:
                continue
            if not (m["map"] or m["outcome"] or m["played"]):
                continue
            g = state["guesses"].setdefault(match_key, {})
            if m["map"]:
                g["map"] = m["map"]
            if m["outcome"] and not m.get("estimatedResult"):
                g.pop("result", None)
                g["confirmed"] = m["outcome"]
            if m["played"] and not m.get("estimatedHeroes"):
                g.pop("picks", None)
                g["lineup"] = m["played"]
        self.persist(row, key, state, report)

    def persist(self, row, key, state, report):
        if row["remember"] and state != self.saved.get(key):
            self.saved[key] = deepcopy(state)
            if not self.flush():
                report["historyWarning"] = True

    def forget(self, row=None):
        prefix = self.prefix(row) if row else ""
        for group in (self.current, self.saved):
            for key in list(group):
                if key.startswith(prefix):
                    del group[key]
        return self.flush(reset=row is None)
