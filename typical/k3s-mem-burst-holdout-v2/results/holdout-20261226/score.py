#!/usr/bin/env python3
"""Offline scorer for k3s-mem-burst-holdout-v2.

Applies the preregistered scoring and pass rule (../../PREREGISTRATION.md,
"Scoring and pass rule") to the committed collects/ and raw/ of this directory
and the frozen ../../freeze/predictions.json.

Usage: python3 score.py [scores-out.json] [measured-out.csv]
Defaults overwrite scores.json and measured.csv in this directory.
"""
import json, glob, os, csv, re, statistics, sys
HERE=os.path.dirname(os.path.abspath(__file__))
# Raw files of the valid applies: <results dir>/raw/<apply id>/<apply id>-<scenario>/
B_RAW=os.path.join(HERE,"raw")
P=json.load(open(os.path.join(HERE,"..","..","freeze","predictions.json")))
pred={}
for p in P["predictions"]:
    k=p["k3sMemBurstFitPrediction"]; pred[(k["scope"]["arm"],k["scope"]["burstN"])]=k["prediction"]

def plateau(d, t0, tot):
    rec=[]
    for s in csv.DictReader(open(f"{d}/samples.csv")):
        t=float(s["ts"])-t0
        used=(float(s["mem_total_kib"])-float(s["mem_available_kib"]))/1024
        pod=float(s["pod_mem_current_bytes"])/1048576 if s["pod_mem_current_bytes"] else None
        rec.append((t,used,pod))
    sc=[r for r in rec if 0<=r[0]<600 and (r[2] is None or r[2]>100)]
    base=statistics.median([r[1] for r in sc])
    keep=[r for r in sc if not (r[1]-base>300)]
    excl=[r for r in sc if (r[1]-base>300)]
    b=max(keep,key=lambda r:r[1])
    # raw max in scored window regardless of pod state, for context
    allsc=[r for r in rec if 0<=r[0]<600]
    rawmax=max(allsc,key=lambda r:r[1])
    unreadable=sum(1 for r in sc if r[2] is None)
    return dict(plateauPeakMiB=b[1], plateauPeakPct=100*b[1]/tot, plateauAtS=b[0], medianBurstMiB=base,
                excluded=[(round(r[0],1),round(r[1],1),None if r[2] is None else round(r[2],1)) for r in excl],
                burstSamples=len(sc), unreadablePodSamples=unreadable, scoredRawMaxMiB=rawmax[1], scoredRawMaxAtS=rawmax[0],
                scoredRawMaxPodMiB=rawmax[2])

def kill_time(d,t0):
    k=None; lines=[]
    if os.path.exists(d+"/kernel-oom.log"):
        for l in open(d+"/kernel-oom.log"):
            lines.append(l.rstrip())
            m=re.match(r"(\d+\.\d+) .*Out of memory: Killed process", l)
            if m and k is None: k=round(float(m.group(1))-t0,1)
    return k, lines

def load(f, invalid=False):
    j=json.load(open(f)); c=j["run"]; a=c["campaign_id"]; N=c["burstN"]
    d=os.path.join(B_RAW,a,f"{a}-k3s-mem-burst-holdout-v2-{N}")
    m=c["node"]["memory"]; pod=c["node"]["pod"]; o=c["oom"]; pr=c["probe"]
    pl=plateau(d,c["t0"]["epochS"],m["memTotalMiB"])
    kt,kl=kill_time(d,c["t0"]["epochS"])
    return dict(applyId=a, rep=c["rep"], arm=c["arm"], machineType=c["machineType"], burstN=N, invalid=invalid,
        valid=c["validity"]["valid"], memTotalMiB=m["memTotalMiB"], nodeIdleUsedMiB=m["idleUsedMiB"],
        nodePeakUsedMiB=m["peakUsedMiB"], nodeMemPeakPctCollected=m["peakUsedPct"], nodePeakAtS=m["peakAtS"],
        nodePeakMiBBurstPlateau=round(pl["plateauPeakMiB"],1), nodeMemPeakPctBurstPlateau=round(pl["plateauPeakPct"],3),
        plateauAtS=round(pl["plateauAtS"],1), plateauMedianBurstMiB=round(pl["medianBurstMiB"],1),
        plateauExcludedSpikes=len(pl["excluded"]), plateauExcludedDetail=pl["excluded"],
        backToBaselineS=m["backToBaselineS"], swapUsedMaxKiB=m["swapUsedMaxKiB"],
        podPeakMiB=pod["peakMiB"], podMemPeakPctOfLimit=pod["peakPctOfLimit"],
        scoredCoveragePct=c["node"]["scoredCoveragePct"], scoredSamples=c["node"]["sampleCount"]["scored"],
        oomKilledCount=o["oomKilledCount"], evictedCount=o["evictedCount"], livenessOrErrorRestartCount=o["livenessOrErrorRestartCount"],
        podRestarts=o["podRestarts"], podRestartReasons=";".join(o["podRestartReasons"]), restartCause=o["restartCause"],
        nodeLevelOomLines=o["nodeLevelOomLines"], podCgroupOomKills=o["podCgroupOomKills"], k3sServiceRestarts=o["k3sServiceRestarts"],
        kernelOomKillAfterT0S=kt, kernelOomLog=kl,
        kubeEvents=[(e.get("atS"),e.get("kind"),e.get("reason")) for e in o.get("kubeEvents",[])],
        probeScoredFailPct=pr["scored"]["failureRatePct"], probeRecoveryFailPct=pr["recovery"]["failureRatePct"],
        probeScoredCount=pr["scored"]["count"], probeScoredOk=pr["scored"]["ok"], probeScoredTimeouts=pr["scored"]["timeouts"], probeScoredNon2xx=pr["scored"]["non2xx"],
        probeScoredP50Ms=pr["scored"]["okP50Ms"], probeScoredP95Ms=pr["scored"]["okP95Ms"],
        burstRequests=c["burst"]["requests"], burstAccepted=c["burst"]["accepted"], burstOther=c["burst"]["other"],
        jobsAccepted=c["jobs"]["accepted"], jobsCompleted=c["jobs"]["completed"], jobsFailed=c["jobs"]["failed"],
        driverPeak10sPct=c["driver"]["peak10sBusyPct"], nodeCpuPeak10sPct=c["node"]["cpu"]["peak10sBusyPct"],
        t0=c["t0"]["epochS"])

reps=[load(f) for f in sorted(glob.glob(os.path.join(HERE,"collects","*.json")))]
# The replaced apply's earlier-rung collects are not committed; their derived rows are
# carried over unchanged from the committed scores.json (informational, never scored).
_prev=os.path.join(HERE,"scores.json")
inv=json.load(open(_prev)).get("invalidApplyCollects",[]) if os.path.exists(_prev) else []
order={"med":0,"std2":1}
reps.sort(key=lambda r:(order[r["arm"]],r["burstN"],r["rep"]))

def cls(e): return "PASS" if e<=15 else ("MARGINAL" if e<=25 else "FAIL")
cells=[]
for arm in ("med","std2"):
    for N in (15,30,55):
        g=[r for r in reps if r["arm"]==arm and r["burstN"]==N]
        p=pred[(arm,N)]
        ind=[1 if (r["oomKilledCount"]>=1 or r["evictedCount"]>=1) else 0 for r in g]
        meas_oom=statistics.mean(ind)>=0.5
        cell=dict(arm=arm, machineType=g[0]["machineType"], burstN=N, reps=len(g), applies=[r["applyId"] for r in g],
                  predictedOom=p["nodeOomKill"], oomIndicators=ind, measuredOom=meas_oom, oomHit=(meas_oom==p["nodeOomKill"]), metrics={})
        spec=[("podMemPeakPct","podMemPeakPctOfLimit",True),("nodeMemPeakPct","nodeMemPeakPctBurstPlateau",True),
              ("probeP50Ms","probeScoredP50Ms", not (arm=="med" and N==55))]
        for pk,mk,scored in spec:
            v=[r[mk] for r in g]; mean=statistics.mean(v); pv=p[pk]
            e=abs(mean-pv)/pv*100
            cell["metrics"][pk]=dict(measuredField=mk, predicted=pv, values=v, mean=mean, median=statistics.median(v), min=min(v), max=max(v),
                                     relErrPct=e, verdict=cls(e), scored=scored)
        v=[r["probeScoredFailPct"] for r in g]; mean=statistics.mean(v)
        if arm=="med" and N==55: ok=mean>=10.0; rule=">= 10.0%"
        else: ok=mean<=5.0; rule="<= 5.0%"
        cell["probeFail"]=dict(predicted=p["probeFailureRatePct"], values=v, mean=mean, rule=rule, passed=ok)
        for mk in ["nodeMemPeakPctCollected","probeScoredP95Ms","probeRecoveryFailPct","scoredCoveragePct","jobsCompleted","podPeakMiB","nodePeakMiBBurstPlateau","kernelOomKillAfterT0S","podRestarts","backToBaselineS"]:
            v=[r[mk] for r in g]
            if any(x is None for x in v): cell.setdefault("info",{})[mk]=v
            else: cell.setdefault("info",{})[mk]=dict(values=v, mean=statistics.mean(v), median=statistics.median(v), min=min(v), max=max(v))
        cells.append(cell)

scored=[(c["arm"],c["burstN"],k,m) for c in cells for k,m in c["metrics"].items() if m["scored"]]
counts={v:sum(1 for s in scored if s[3]["verdict"]==v) for v in ("PASS","MARGINAL","FAIL")}
gates=dict(completeness=dict(validCollects=sum(1 for r in reps if r["valid"]), required=18, passed=len(reps)==18 and all(r["valid"] for r in reps) and all(c["reps"]==3 for c in cells)),
           oom=dict(hits=sum(c["oomHit"] for c in cells), of=6, passed=all(c["oomHit"] for c in cells)),
           relative=dict(cells=len(scored), **counts, passed=len(scored)==17 and counts["FAIL"]==0),
           probeFail=dict(passed_cells=sum(c["probeFail"]["passed"] for c in cells), of=6, passed=all(c["probeFail"]["passed"] for c in cells)))
verdict="PASS" if all(g["passed"] for g in gates.values()) else "FAIL"
out=dict(campaign="k3s-mem-burst-holdout-v2", verdict=verdict, gates=gates, cells=cells, reps=reps, invalidApplyCollects=inv)
OUT=sys.argv[1] if len(sys.argv)>1 else os.path.join(HERE,"scores.json")
json.dump(out, open(OUT,"w"), indent=1, default=str)

cols=["applyId","rep","arm","machineType","burstN","valid","memTotalMiB","nodeIdleUsedMiB","nodePeakUsedMiB","nodeMemPeakPctCollected","nodePeakAtS",
 "nodePeakMiBBurstPlateau","nodeMemPeakPctBurstPlateau","plateauAtS","plateauMedianBurstMiB","plateauExcludedSpikes","backToBaselineS","swapUsedMaxKiB",
 "podPeakMiB","podMemPeakPctOfLimit","scoredCoveragePct","scoredSamples","oomKilledCount","evictedCount","livenessOrErrorRestartCount","podRestarts","podRestartReasons","restartCause",
 "nodeLevelOomLines","podCgroupOomKills","k3sServiceRestarts","kernelOomKillAfterT0S","probeScoredFailPct","probeRecoveryFailPct","probeScoredCount","probeScoredOk","probeScoredTimeouts","probeScoredNon2xx",
 "probeScoredP50Ms","probeScoredP95Ms","burstRequests","burstAccepted","burstOther","jobsAccepted","jobsCompleted","jobsFailed","driverPeak10sPct","nodeCpuPeak10sPct"]
CSVOUT=sys.argv[2] if len(sys.argv)>2 else os.path.join(HERE,"measured.csv")
with open(CSVOUT,"w",newline="") as fh:
    w=csv.DictWriter(fh,fieldnames=cols,lineterminator="\n"); w.writeheader()
    for r in reps: w.writerow({k:("" if r[k] is None else r[k]) for k in cols})
print("VERDICT",verdict); print(json.dumps(gates))
for c in cells:
    print(f"\n{c['arm']} N={c['burstN']} predOOM={c['predictedOom']} ind={c['oomIndicators']} measOOM={c['measuredOom']} hit={c['oomHit']}")
    for k,m in c["metrics"].items():
        print(f"  {k:15s} pred={m['predicted']:.4f} mean={m['mean']:.4f} vals={[round(x,3) for x in m['values']]} err={m['relErrPct']:.2f}% {m['verdict']}{'' if m['scored'] else ' (info)'}")
    pf=c["probeFail"]; print(f"  probeFail pred={pf['predicted']} mean={pf['mean']:.3f} vals={pf['values']} {pf['rule']} {'PASS' if pf['passed'] else 'FAIL'}")
    for k,v in c["info"].items(): print(f"    info {k}: {v if isinstance(v,list) else [round(x,3) for x in v['values']]}")
print("\nPER REP")
for r in reps+inv:
    print(("INV " if r["invalid"] else "")+f"{r['applyId'][24:]} N={r['burstN']} pod={r['podPeakMiB']}MiB {r['podMemPeakPctOfLimit']}% coll={r['nodeMemPeakPctCollected']}% @{r['nodePeakAtS']}s plat={r['nodeMemPeakPctBurstPlateau']}% ({r['nodePeakMiBBurstPlateau']}MiB @{r['plateauAtS']}s, excl {r['plateauExcludedSpikes']} {r['plateauExcludedDetail'][:4]}) oom={r['oomKilledCount']} ev={r['evictedCount']} live={r['livenessOrErrorRestartCount']} restarts={r['podRestarts']} {r['podRestartReasons']} cause={r['restartCause']} nodeOomLines={r['nodeLevelOomLines']} cgOom={r['podCgroupOomKills']} kill@{r['kernelOomKillAfterT0S']} fail={r['probeScoredFailPct']} rec={r['probeRecoveryFailPct']} p50={r['probeScoredP50Ms']} p95={r['probeScoredP95Ms']} cov={r['scoredCoveragePct']} jobs={r['jobsCompleted']}/{r['jobsAccepted']} back={r['backToBaselineS']} ev={r['kubeEvents']}")
