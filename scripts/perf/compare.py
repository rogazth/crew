#!/usr/bin/env python3
"""Before/after tables from two tags of the perf suite.

  python3 -I scripts/perf/compare.py <base raw dir> <base tag> <head raw dir> <head tag> > table.md

Each row: p50 / p95 (sd) for base and head, the change of p50, and a verdict that is
"better"/"worse" only when the change is over 10 percent AND over twice the larger sd
(otherwise "same": inside the variance).
"""
import json, os, sys

bdir, btag, hdir, htag = sys.argv[1:5]


def load(d, tag, name):
    p = os.path.join(d, f"{tag}-{name}.json")
    if not os.path.exists(p):
        return None
    j = json.load(open(p)).get(name)
    return None if j is None or "error" in j else j


def st(x):
    return x if isinstance(x, dict) and x.get("n") else None


def get(o, path):
    for k in path.split("."):
        if o is None:
            return None
        o = o.get(k) if isinstance(o, dict) else None
    return o


# scenario -> list of (label, extractor(json) -> stats dict)
def sw(key, path):
    return (f"{path}", lambda j, p=path, k=key: st(get(j, f"{k}.{p}")))


def rows(name, j):
    out = []
    add = lambda label, s: out.append((label, st(s)))
    if name == "switch":
        for sect, lab in (("summary", "warm"), ("coldSummary", "cold")):
            for k in ("seen", "inputToSettled", "longTasks", "longTaskMs", "dropped", "commits", "main.script", "main.style", "main.layout"):
                add(f"{lab} {k}", get(j, f"{sect}.{k}") or (j.get(sect, {}) or {}).get(k))
        add("react components rendered per switch", get(j, "reactPass.renderedPer"))
        add("react commits per switch", get(j, "reactPass.commits"))
    elif name == "switchload":
        for size, v in (j.get("bySize") or {}).items():
            for k in ("seen", "inputToSettled", "longTaskMs", "dropped", "main.style"):
                add(f"{size} msgs loaded: {k}", v.get(k))
        u = j.get("underStreaming") or {}
        for k in ("seen", "inputToSettled", "longTaskMs", "dropped", "commits"):
            add(f"under streaming: {k}", u.get(k))
        add("under streaming: components rendered", get(u, "census.renderedPer"))
    elif name == "tabs":
        for sect in ("cold", "warm"):
            for k in ("seen", "inputToSettled", "longTaskMs", "dropped", "main.script"):
                add(f"{sect} tab {k}", get(j, f"tabSwitch.{sect}.{k}") or (get(j, f"tabSwitch.{sect}") or {}).get(k))
    elif name == "typing":
        for c, v in (j.get("conditions") or {}).items():
            add(f"{c}: key to paint ms", v.get("keyToPaintMs"))
            add(f"{c}: long tasks", v.get("longTasks"))
    elif name == "stream":
        for c, v in (j.get("conditions") or {}).items():
            for k in ("scriptMsPerSec", "layoutStyleMsPerSec", "commitsPerSec", "longTasks", "dropped"):
                add(f"{c}: {k}", v.get(k))
            add(f"{c}: components rendered / 15 s", get(v, "census.renderedPer"))
    elif name == "burst":
        for size, v in (j.get("bySize") or {}).items():
            for k in ("scriptMsPerSec", "layoutStyleMsPerSec", "longTasks", "longestTask", "dropped"):
                add(f"visible, {size} loaded: {k}", v.get(k))
        for k, v in (j.get("hiddenAt4000") or {}).items():
            add(f"hidden: {k}", v)
    elif name == "burstagents":
        for label, v in j.items():
            if not isinstance(v, dict):
                continue
            for k in ("scriptMsPerSec", "layoutStyleMsPerSec", "longTasks", "longestTask", "commitsPerSec"):
                add(f"{label}: {k}", v.get(k))
    elif name == "scroll":
        for k in ("inputToSettled", "longTaskMs", "dropped", "main.style", "main.script"):
            add(f"load earlier click: {k}", get(j, f"loads.perClick.{k}") or (get(j, "loads.perClick") or {}).get(k))
        for d in ("up", "down"):
            for k in ("dropped", "longTasks", "longTaskMs", "main.script", "main.style"):
                add(f"scroll {d}: {k}", (get(j, f"scroll.{d}") or {}).get(k))
    elif name == "storm":
        for k in ("inputToSettled", "longTasks", "longTaskMs", "longestTask", "dropped", "commits", "main.script", "main.style", "crewdCpuMs"):
            add(k, (j.get("summary") or {}).get(k))
        add("components rendered", get(j, "census.renderedPer"))
    elif name == "idle":
        for w in j.get("windows", []):
            for k in ("scriptMsPerSec", "taskMsPerSec", "commitsPerSec"):
                out.append((f"{w['label']}: {k}", {"n": 1, "p50": w[k], "p95": w[k], "sd": 0}))
    elif name == "hidden":
        for n, v in (j.get("curve") or {}).items():
            add(f"{n} chats mounted, quiet: script ms/s", v["quiet"]["scriptMsPerSec"])
            add(f"{n} chats mounted, 4 hidden streaming: script ms/s", v["hidden-4 streaming"]["scriptMsPerSec"])
            add(f"{n} chats mounted, 4 hidden streaming: commits/s", v["hidden-4 streaming"]["commitsPerSec"])
            add(f"{n} chats mounted, 4 hidden streaming: key to paint ms", v["hidden-4 streaming"]["keyToPaintMs"])
            out.append((f"{n} chats mounted: DOM nodes", {"n": 1, "p50": v["heap"]["nodes"], "p95": v["heap"]["nodes"], "sd": 0}))
            out.append((f"{n} chats mounted: heap MB", {"n": 1, "p50": v["heap"]["heapMb"], "p95": v["heap"]["heapMb"], "sd": 0}))
    return out


def fmt(s):
    if not s:
        return "n/a"
    sd = s.get("sd", 0)
    p95 = s.get("p95", s["p50"])
    return f"{s['p50']:g} / {p95:g} (sd {sd:g})" if s.get("n", 0) > 1 else f"{s['p50']:g}"


def verdict(b, h):
    if not b or not h:
        return "", ""
    d = h["p50"] - b["p50"]
    pct = (d / b["p50"] * 100) if b["p50"] else (0 if d == 0 else 100)
    sd = max(b.get("sd", 0), h.get("sd", 0))
    if abs(d) > 0.1 * abs(b["p50"]) and abs(d) > 2 * sd and abs(d) > 0.5:
        return f"{pct:+.0f}%", "worse" if d > 0 else "better"
    return f"{pct:+.0f}%", "same"


worse = []
better = 0
total = 0
for name in sys.argv[5:] or ["switch", "switchload", "tabs", "typing", "stream", "burst", "burstagents", "scroll", "storm", "idle", "hidden"]:
    b, h = load(bdir, btag, name), load(hdir, htag, name)
    print(f"\n### {name}\n")
    if not b or not h:
        print(f"missing data: base {'ok' if b else 'MISSING'}, head {'ok' if h else 'MISSING'}\n")
        continue
    hb = dict(rows(name, h))
    print("| metric | base p50 / p95 (sd) | head p50 / p95 (sd) | change of p50 | verdict |")
    print("|---|---|---|---|---|")
    for label, bs in rows(name, b):
        hs = hb.get(label)
        pct, v = verdict(bs, hs)
        if bs is None and hs is None:
            continue
        total += 1
        if v == "worse":
            worse.append((name, label, fmt(bs), fmt(hs), pct))
        if v == "better":
            better += 1
        print(f"| {label} | {fmt(bs)} | {fmt(hs)} | {pct} | {v} |")

print("\n### summary of verdicts\n")
print(f"{total} metrics compared, {better} better, {len(worse)} worse (beyond 10 percent and 2 sd), rest inside variance.\n")
for w in worse:
    print(f"- WORSE {w[0]}: {w[1]}: {w[2]} -> {w[3]} ({w[4]})")
