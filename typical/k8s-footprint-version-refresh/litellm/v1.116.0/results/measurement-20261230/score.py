#!/usr/bin/env python3
"""Offline scorer for the LiteLLM v1.116.0 k8s-footprint version refresh.

Applies the standing protocol's aggregation, receipt-readiness and version-range
rules (../../../../PROTOCOL.md, "Aggregation and receipt readiness" and
"Version-range rule") to the committed collects/ of this directory, cross-checks
each collect against the pinned reducer's output committed under
raw/<apply id>/<run id>/reduced/apply.json, and compares the LiteLLM medians
with the k8s-footprint-wave1.2 baseline (LiteLLM v1.115.1).

Usage: python3 score.py [scores-out.json] [measured-out.csv]
Defaults overwrite scores.json and measured.csv in this directory.
"""
import json, os, statistics, csv, hashlib, sys, gzip

HERE = os.path.dirname(os.path.abspath(__file__))
COLLECTS = f'{HERE}/collects'
RAW = f'{HERE}/raw'
BASELINE = os.path.normpath(f'{HERE}/../../../../../k8s-footprint-wave1.2/results/measurement-20261228/scores.json')
OUT = sys.argv[1] if len(sys.argv) > 1 else f'{HERE}/scores.json'
CSVOUT = sys.argv[2] if len(sys.argv) > 2 else f'{HERE}/measured.csv'

REPS = [('r1', 'k8s-litellm-refresh-r1-std2-20261230'),
        ('r2', 'k8s-litellm-refresh-r2-std2-20261230'),
        ('r3', 'k8s-litellm-refresh-r3-std2-20261230')]
STAGES = ['bare-os', 'stock-k3s', 'argo-cd', 'litellm-idle', 'litellm-loaded']
PIN = 'a03dffe295419ef8909428201fa6145dacb5e367'
INPUT = {'version': 'v1.116.0',
         'indexDigest': 'sha256:3da50b8ad7c69c7188b1da1bde3c42f0b60d87abdf4d931a374e916dfc041c31',
         'amd64Digest': 'sha256:afa959225e1c24d7a097649f98f4534038826a63bba161948be6091056867db3',
         'image': 'docker.io/litellm/litellm:v1.116.0@sha256:3da50b8ad7c69c7188b1da1bde3c42f0b60d87abdf4d931a374e916dfc041c31'}

C = {lab: json.load(open(f'{COLLECTS}/{aid}.collect.json')) for lab, aid in REPS}
RUN = {lab: C[lab]['run'] for lab, _ in REPS}

def sha(p):
    return hashlib.sha256(open(p, 'rb').read()).hexdigest()

def fsha(p):
    data = gzip.open(p, 'rb').read() if p.endswith('.gz') else open(p, 'rb').read()
    return hashlib.sha256(data).hexdigest()

per_rep = {}
for lab, aid in REPS:
    top, c = C[lab], RUN[lab]
    d = f'{RAW}/{aid}/{aid}-k8s-footprint-litellm-refresh'
    rc = json.load(open(f'{d}/reduced/apply.json'))
    stages = {}
    for s in STAGES:
        sc = c['stageCollects'][s]
        stages[s] = {
            'nodeUsedMiBMedian': sc['node']['usedMiBMedian'],
            'nodeCpuMillicores': sc['node']['cpuMillicores'],
            'cpuStealPct': sc['node']['cpuStealPct'],
            'windowSeconds': sc['windowSeconds'], 'samples': sc['samples'],
            'sampleCoverage': sc['sampleCoverage'],
            'windowStartEpochS': sc['windowStartEpochS'],
            'restartsInWindow': sc['podHealth']['restartsInWindow'],
            'maxRestartCount': sc['podHealth']['maxRestartCount'],
            'podsNotReady': sc['podHealth']['podsNotReady'],
            'stageValid': sc['validity']['valid'],
        }
    order_ok = c['stages'] == STAGES and all(
        stages[a]['windowStartEpochS'] < stages[b]['windowStartEpochS'] for a, b in zip(STAGES, STAGES[1:]))
    raw_diff = []
    for f, h in c['rawFiles']['sha256'].items():
        p = f'{d}/{f}' if os.path.exists(f'{d}/{f}') else f'{d}/{f}.gz'
        if fsha(p) != h:
            raw_diff.append(f)
    # The adapter adds k6Status and stubOk to loadedStage; compare the reducer's own fields.
    agree = (rc['litellm'] == c['litellm'] and rc['components'] == c['components']
             and rc['validity']['valid'] == c['validity']['valid']
             and all(c['loadedStage'].get(k) == v for k, v in rc['loadedStage'].items())
             and all(rc['stageSummaries'][s]['node'] == c['stageCollects'][s]['node'] for s in STAGES))
    per_rep[lab] = {
        'applyId': aid, 'rep': c['rep'], 'replacement': c['replacement'], 'zone': c['zone'],
        'adapterVersion': top['adapterVersion'], 'scenario': top['scenario'],
        'measurementSha': c['measurementSha'], 'campaign': c['campaign'],
        'timing': c['timing'], 'stagesInOrder': order_ok, 'stages': stages,
        'litellm': {'idle': c['litellm']['idle'], 'loaded': c['litellm']['loaded'], 'crossCheck': c['litellm']['crossCheck']},
        'components': c['components'],
        'loadedStage': c['loadedStage'],
        'pins': c['pins'], 'litellmInput': c['litellmInput'], 'litellmInputChecks': c['litellmInputChecks'],
        'litellmRefresh': c['litellmRefresh'],
        'covariates': c['covariates'], 'kernelOomLines': c['kernelOomLines'], 'validity': c['validity'],
        'inputMatchesRecord': c['litellmInput'] == INPUT,
        'rawFilesDifferingFromRecordedHashes': raw_diff,
        'recomputedReducerAgrees': agree,
    }

def q(kind, fn, src=RUN):
    vals = {lab: fn(src[lab]) for lab, _ in REPS}
    v = list(vals.values())
    med = round(statistics.median(v), 3)
    spread = round(max(v) - min(v), 3)
    absol = 16 if kind == 'memory' else 20
    by_pct = spread <= 0.10 * med
    by_abs = spread <= absol
    return {'kind': kind, 'perRep': vals, 'median': med, 'min': min(v), 'max': max(v),
            'spread': spread, 'spreadPctOfMedian': round(spread / med * 100, 3) if med else None,
            'tenPctOfMedian': round(0.10 * med, 3), 'absoluteAllowance': absol,
            'passesByPct': by_pct, 'passesByAbsolute': by_abs, 'receiptReady': by_pct or by_abs}

metrics = {
    'litellm.idle.memoryRssMiB': q('memory', lambda c: c['litellm']['idle']['memoryRssMiB']),
    'litellm.idle.cpuMillicores': q('cpu', lambda c: c['litellm']['idle']['cpuMillicores']),
    'litellm.loaded.memoryRssMiB': q('memory', lambda c: c['litellm']['loaded']['memoryRssMiB']),
    'litellm.loaded.cpuMillicores': q('cpu', lambda c: c['litellm']['loaded']['cpuMillicores']),
}
repeats = {
    'k3s.memoryMiB': q('memory', lambda c: c['components']['k3s']['memoryMiB']),
    'k3s.cpuMillicores': q('cpu', lambda c: c['components']['k3s']['cpuMillicores']),
    'argo-cd.memoryMiB': q('memory', lambda c: c['components']['argo-cd']['memoryMiB']),
    'argo-cd.cpuMillicores': q('cpu', lambda c: c['components']['argo-cd']['cpuMillicores']),
}

all_valid = all(RUN[l]['validity']['valid'] is True and RUN[l]['validity']['problems'] == [] for l, _ in REPS)
all_pins = all(RUN[l]['measurementSha'] == PIN and RUN[l]['validity']['pinsMatch'] is True
               and all(RUN[l]['litellmInputChecks'].values()) and RUN[l]['litellmInput'] == INPUT
               and C[l]['adapterVersion'] == '1.19.0' and C[l]['scenario'] == 'k8s-footprint-litellm-refresh'
               for l, _ in REPS)
ge_medians = metrics['litellm.loaded.memoryRssMiB']['median'] >= metrics['litellm.idle.memoryRssMiB']['median']
ge_each = {lab: RUN[lab]['litellm']['loaded']['memoryRssMiB'] >= RUN[lab]['litellm']['idle']['memoryRssMiB'] for lab, _ in REPS}
litellm_ready = all_valid and ge_medians and all(metrics[k]['receiptReady'] for k in metrics)

base = json.load(open(BASELINE))
bm = base['metrics']
baseline = {k: {'median': bm[k]['median'], 'receiptReady': bm[k]['receiptReady'], 'perRep': bm[k]['perRep']}
            for k in list(metrics) + list(repeats)}
baseline_ready = all(baseline[k]['receiptReady'] for k in metrics) and base['allRepsValid'] is True

drift = {}
for k, m in metrics.items():
    a, b = baseline[k]['median'], m['median']
    diff = round(abs(a - b), 3)
    tol = 16 if m['kind'] == 'memory' else 20
    by_pct = diff <= 0.10 * max(a, b)
    by_abs = diff <= tol
    drift[k] = {'baselineMedian': a, 'refreshMedian': b, 'signedDrift': round(b - a, 3),
                'signedDriftPctOfBaseline': round((b - a) / a * 100, 3), 'absDrift': diff,
                'absDriftPctOfMax': round(diff / max(a, b) * 100, 3),
                'tenPctOfMax': round(0.10 * max(a, b), 3), 'absoluteAllowance': tol,
                'passesByPct': by_pct, 'passesByAbsolute': by_abs, 'passes': by_pct or by_abs}

repeat_compare = {k: {'baselineMedian': baseline[k]['median'], 'refreshMedian': v['median'],
                      'signedDrift': round(v['median'] - baseline[k]['median'], 3),
                      'refreshReceiptReady': v['receiptReady']} for k, v in repeats.items()}

cond1 = all_valid and litellm_ready and baseline_ready
cond2 = True  # v1.116.0 ran on pin a03dffe2 of this protocol; the other endpoint is the wave 1.2 baseline
cond3 = all(d['passes'] for d in drift.values())
range_compatible = cond1 and cond2 and cond3

scores = {
    'campaign': 'k8s-footprint-litellm-refresh',
    'scenarioKey': 'k8s-footprint-litellm-refresh',
    'refresh': {'tag': 'v1.116.0', 'indexDigest': INPUT['indexDigest'], 'amd64Digest': INPUT['amd64Digest']},
    'checkout': '7914983e5db8e807c202a6abd226445cd7bb2118',
    'measurementPin': PIN,
    'validReps': [a for _, a in REPS],
    'archives': {
        'collects': {'sha256': sha(f'{HERE}/archives/k8s-litellm-refresh-v1.116.0-collects-redacted.tar.gz')},
        'fullRedacted': {'sha256': sha(f'{HERE}/archives/k8s-litellm-refresh-v1.116.0-paid-redacted.tar.gz')},
    },
    'rules': {
        'catalogValue': 'median of the 3 valid reps, per quantity',
        'receiptReady': 'all 3 reps valid AND spread (max-min) <= 10% of the median, OR spread <= 16 MiB (memory) / 20 millicores (CPU)',
        'litellmConstraint': 'loaded.memoryRssMiB >= idle.memoryRssMiB (medians)',
        'rangeRule': 'A (v1.115.1 baseline) and B (v1.116.0) are range-compatible when (1) both have 3 of 3 valid reps and all four LiteLLM quantities receipt-ready at both endpoints, (2) same protocol pin or one endpoint is the wave 1.2 baseline, (3) for each of the four quantities |a-b| <= 0.10 x max(a,b) OR |a-b| <= 16 MiB (memory) / 20 millicores (CPU)',
        'rounding': 'protocol states none; values kept at the reducer precision of 3 decimals',
    },
    'perRep': per_rep,
    'metrics': metrics,
    'k3sArgoRepeats': repeats,
    'k3sArgoRepeatsVsWave12': repeat_compare,
    'allRepsValid': all_valid,
    'allPinsMatch': all_pins,
    'litellmLoadedGeIdleMedians': ge_medians,
    'litellmLoadedGeIdleEachRep': ge_each,
    'litellmQuantitiesReceiptReady': {k: m['receiptReady'] for k, m in metrics.items()},
    'litellmEntryReceiptReady': litellm_ready,
    'baselineWave12': {'version': 'v1.115.1', 'measurementPin': base['measurementPin'],
                       'allRepsValid': base['allRepsValid'], 'litellmQuantities': {k: baseline[k] for k in metrics}},
    'drift': drift,
    'rangeDecision': {
        'condition1BothEndpointsValidAndReceiptReady': cond1,
        'condition1Detail': {'refreshAllValid': all_valid, 'refreshLitellmEntryReceiptReady': litellm_ready,
                             'baselineAllValidAndReceiptReady': baseline_ready},
        'condition2Pin': cond2,
        'condition3AllFourQuantitiesWithinTolerance': cond3,
        'rangeCompatible': range_compatible,
        'verdict': ('range-compatible: one catalog entry may cover the stable LiteLLM releases from v1.115.1 through v1.116.0, using the v1.116.0 values'
                    if range_compatible else
                    'not range-compatible: each measured release keeps its own entry, and no range is proposed between them'),
    },
    'proposedCatalogEntry': ({
        'kind': 'image', 'repository': 'docker.io/litellm/litellm', 'measuredDigest': INPUT['amd64Digest'],
        'idle': {'memoryRssMiB': metrics['litellm.idle.memoryRssMiB']['median'], 'cpuMillicores': metrics['litellm.idle.cpuMillicores']['median']},
        'loaded': {'memoryRssMiB': metrics['litellm.loaded.memoryRssMiB']['median'], 'cpuMillicores': metrics['litellm.loaded.cpuMillicores']['median']},
        'receiptId': 'k8s-footprint-litellm-refresh-v1.116.0-<YYYYMMDD>', 'measuredVersion': 'v1.116.0', 'measuredAt': '<YYYY-MM-DD>',
    } if litellm_ready else None),
}
json.dump(scores, open(OUT, 'w'), indent=2)

print('allRepsValid', all_valid, 'allPinsMatch', all_pins, 'agree', {l: per_rep[l]['recomputedReducerAgrees'] for l, _ in REPS})
print(f"{'quantity':32s} {'r1':>9s} {'r2':>9s} {'r3':>9s} {'median':>9s} {'spread':>8s} {'pct':>7s} ready")
for m, v in list(metrics.items()) + list(repeats.items()):
    p = v['perRep']
    print(f"{m:32s} {p['r1']:9.3f} {p['r2']:9.3f} {p['r3']:9.3f} {v['median']:9.3f} {v['spread']:8.3f} {v['spreadPctOfMedian']:7.3f} {v['receiptReady']} pct={v['passesByPct']} abs={v['passesByAbsolute']}")
for k, d in drift.items():
    print('drift', k, d)
print('litellmEntryReceiptReady', litellm_ready, 'loaded>=idle', ge_medians, ge_each)
print(json.dumps(scores['rangeDecision'], indent=1))

with open(CSVOUT, 'w', newline='') as f:
    w = csv.writer(f)
    w.writerow(['section', 'rep', 'apply_id', 'stage_or_metric', 'node_used_mib', 'node_cpu_millicores', 'value', 'unit'])
    for lab, aid in REPS:
        for s in STAGES:
            st = per_rep[lab]['stages'][s]
            w.writerow(['stage', lab, aid, s, st['nodeUsedMiBMedian'], st['nodeCpuMillicores'], '', ''])
        for stt in ('idle', 'loaded'):
            for k, unit in (('memoryRssMiB', 'MiB'), ('cpuMillicores', 'millicores')):
                w.writerow(['litellm', lab, aid, f'litellm.{stt}.{k}', '', '', RUN[lab]['litellm'][stt][k], unit])
        for comp in ('k3s', 'argo-cd'):
            for k, unit in (('memoryMiB', 'MiB'), ('cpuMillicores', 'millicores')):
                w.writerow([comp, lab, aid, f'{comp}.{k}', '', '', RUN[lab]['components'][comp][k], unit])
    for m, v in list(metrics.items()) + list(repeats.items()):
        unit = 'MiB' if v['kind'] == 'memory' else 'millicores'
        w.writerow(['median', 'median', '', m, '', '', v['median'], unit])
        w.writerow(['spread', 'max-min', '', m, '', '', v['spread'], unit])
