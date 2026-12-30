#!/usr/bin/env python3
"""Offline scorer for k8s-footprint-wave2.

Applies the preregistered aggregation and receipt-readiness rule
(../../PREREGISTRATION.md, "Aggregation and receipt readiness") to the
committed collects/ of this directory, and cross-checks each collect against
the pinned reducer's output committed under raw/<apply id>/<run id>/reduced/.

Usage: python3 score.py [scores-out.json] [measured-out.csv]
Defaults overwrite scores.json and measured.csv in this directory.
"""
import json, os, statistics, csv, hashlib, sys

HERE = os.path.dirname(os.path.abspath(__file__))
COLLECTS = f'{HERE}/collects'
RAW = f'{HERE}/raw'
OUT = sys.argv[1] if len(sys.argv) > 1 else f'{HERE}/scores.json'
CSVOUT = sys.argv[2] if len(sys.argv) > 2 else f'{HERE}/measured.csv'

REPS = [('r1', 'k8s-footprint-wave2-r1-std2-20261229'),
        ('r2', 'k8s-footprint-wave2-r2-std2-20261229'),
        ('r3a', 'k8s-footprint-wave2-r3-std2a-20261230')]
INVALID = ['k8s-footprint-wave2-r3-std2-20261230']
IMAGES = ['postgres', 'redis', 'mongo', 'prometheus', 'grafana', 'ollama']
STAGES = ['bare-os', 'stock-k3s'] + [f'{i}-{s}' for i in IMAGES for s in ('idle', 'loaded')]
PIN = '24dcbc8a9718792fa92b846704cf3bdac8cae4c8'

C = {lab: json.load(open(f'{COLLECTS}/{aid}.collect.json'))['run'] for lab, aid in REPS}
assert not any(os.path.exists(f'{COLLECTS}/{a}.collect.json') for a in INVALID), 'invalid r3 must not be among the scored collects'

per_rep = {}
for lab, aid in REPS:
    c = C[lab]
    rc = json.load(open(f'{RAW}/{aid}/{aid}-k8s-footprint-wave2/reduced/apply.json'))
    stages = {}
    for s in STAGES:
        sc = c['stageCollects'][s]
        stages[s] = {
            'nodeUsedMiBMedian': sc['node']['usedMiBMedian'],
            'nodeCpuMillicores': sc['node']['cpuMillicores'],
            'cpuStealPct': sc['node']['cpuStealPct'],
            'windowSeconds': sc['windowSeconds'], 'samples': sc['samples'],
            'sampleCoverage': sc['sampleCoverage'],
            'restartsInWindow': sc['podHealth']['restartsInWindow'],
            'preWindowMaxRestartCount': sc['podHealth']['preWindowMaxRestartCount'],
            'maxRestartCount': sc['podHealth']['maxRestartCount'],
            'podsNotReady': sc['podHealth']['podsNotReady'],
            'stageValid': sc['validity']['valid'],
        }
    imgs = {}
    for im in IMAGES:
        v = c['images'][im]
        imgs[im] = {'memoryMetric': v['memoryMetric'], 'idle': v['idle'], 'loaded': v['loaded'],
                    'loadedMemoryAtLeastIdle': v['loadedMemoryAtLeastIdle'], 'driverCpuPct': v['driverCpuPct'],
                    'load': {k: v['load'].get(k) for k in ['exitCode', 'failed', 'failedRate', 'succeeded', 'scheduled']},
                    'scrape': v['load'].get('scrape'),
                    'teardownGone': v['teardown'].get('gone'), 'teardownReturned': v['teardown'].get('returned'),
                    'crossCheck': v['crossCheck']}
    agree_imgs = all(
        rc['images'][im][st][k] == c['images'][im][st][k]
        for im in IMAGES for st in ('idle', 'loaded') for k in ('memoryRssMiB', 'cpuMillicores'))
    per_rep[lab] = {
        'applyId': aid, 'rep': c['rep'], 'replacement': c['replacement'], 'zone': c['zone'],
        'measurementSha': c['measurementSha'], 'adapterVersion': c['adapterVersion'], 'scenario': c['scenario'],
        'timing': c['timing'], 'stages': stages, 'k3sBaseline': c['k3sBaseline'], 'images': imgs,
        'pinChecks': c['pinChecks'], 'covariates': c['covariates'], 'validity': c['validity'],
        'kernelOomLines': c['kernelOomLines'],
        'recomputedReducerAgrees': agree_imgs and rc['validity']['valid'] == c['validity']['valid']
            and all(rc['stageSummaries'][s]['node'] == c['stageCollects'][s]['node'] for s in STAGES)
            if 'stageSummaries' in rc else agree_imgs and rc['validity']['valid'] == c['validity']['valid'],
    }

def q(kind, fn):
    vals = {lab: fn(C[lab]) for lab, _ in REPS}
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

metrics = {}
for im in IMAGES:
    for st in ('idle', 'loaded'):
        metrics[f'{im}.{st}.memoryRssMiB'] = q('memory', lambda c, im=im, st=st: c['images'][im][st]['memoryRssMiB'])
        metrics[f'{im}.{st}.cpuMillicores'] = q('cpu', lambda c, im=im, st=st: c['images'][im][st]['cpuMillicores'])

all_valid = all(C[l]['validity']['valid'] is True and C[l]['validity']['problems'] == [] for l, _ in REPS)
all_pins = all(all(C[l]['pinChecks'].values()) and C[l]['measurementSha'] == PIN for l, _ in REPS)

images_out = {}
proposed = {}
for im in IMAGES:
    keys = [k for k in metrics if k.startswith(im + '.')]
    ge = metrics[f'{im}.loaded.memoryRssMiB']['median'] >= metrics[f'{im}.idle.memoryRssMiB']['median']
    ge_each = {lab: C[lab]['images'][im]['loadedMemoryAtLeastIdle'] for lab, _ in REPS}
    ready = all_valid and ge and all(metrics[k]['receiptReady'] for k in keys)
    images_out[im] = {'memoryMetric': C['r1']['images'][im]['memoryMetric'],
                      'quantitiesReceiptReady': {k: metrics[k]['receiptReady'] for k in keys},
                      'loadedGeIdleMedians': ge, 'loadedGeIdleEachRep': ge_each,
                      'entryProposed': ready}
    if ready:
        v = C['r1']['images'][im]
        M = {k: metrics[k]['median'] for k in keys}
        proposed[im] = {
            'kind': 'image', 'repository': v['repository'], 'measuredDigest': v['amd64Digest'],
            'indexDigest': v['measuredDigest'],
            'idle': {'memoryRssMiB': M[f'{im}.idle.memoryRssMiB'], 'cpuMillicores': M[f'{im}.idle.cpuMillicores']},
            'loaded': {'memoryRssMiB': M[f'{im}.loaded.memoryRssMiB'], 'cpuMillicores': M[f'{im}.loaded.cpuMillicores']},
            'memoryMetric': v['memoryMetric'],
            'receiptId': f'k8s-footprint-wave2-{im}-<YYYYMMDD>', 'measuredVersion': v['measuredVersion'],
            'measuredAt': '<YYYY-MM-DD>',
        }
        if im == 'ollama':
            proposed[im]['model'] = 'qwen2.5:0.5b'
            proposed[im]['modelManifestDigest'] = C['r1']['covariates']['ollamaModelDigest']

def sha(p):
    return hashlib.sha256(open(p, 'rb').read()).hexdigest()

scores = {
    'campaign': 'k8s-footprint-wave2',
    'scenarioKey': 'k8s-footprint-wave2',
    'preregMergeCommit': 'f069ef9ad6abfa37217083e160d31f7261108da7',
    'measurementPin': PIN,
    'validReps': [a for _, a in REPS],
    'invalidApplies': {INVALID[0]: 'runner workspace restart cut off the controller during prometheus-idle; runner fault, not scored'},
    'archives': {
        'collects': {'sha256': sha(f'{HERE}/archives/k8s-footprint-wave2-collects-redacted.tar.gz'),
                     'runnerSha256': 'ca784f4bb2f04f0d2421bb731823d9c6edc221907c35ba746a44ee02783b1389'},
        'fullRedactedAsReturned': {'runnerSha256': 'a8f56f8cd6c4962887d20d30561eb78a5107c2b60948a4a27f004ed06b438e69',
                                   'committed': False,
                                   'note': 'not committed: it contains the runner git remote host name; see RESULTS.md, Redaction'},
        'fullRedactedSanitized': {'sha256': sha(f'{HERE}/archives/k8s-footprint-wave2-paid-redacted-sanitized.tar.gz')},
    },
    'rules': {
        'catalogValue': 'median of the 3 valid reps, per quantity',
        'receiptReady': 'all 3 reps valid AND spread (max-min) <= 10% of the median, OR spread <= 16 MiB (memory) / 20 millicores (CPU)',
        'loadedGeIdle': 'loaded.memoryRssMiB median >= idle.memoryRssMiB median, per image; failing image gets no proposed entry',
        'perImageIndependence': 'receipt readiness decided per image',
        'rounding': 'prereg states none; values kept at the reducer precision of 3 decimals',
    },
    'perRep': per_rep,
    'metrics': metrics,
    'allRepsValid': all_valid,
    'allPinsMatch': all_pins,
    'images': images_out,
    'proposedCatalogEntries': proposed,
}
json.dump(scores, open(OUT, 'w'), indent=2)

print('allRepsValid', all_valid, 'allPinsMatch', all_pins, 'agree', {l: per_rep[l]['recomputedReducerAgrees'] for l, _ in REPS})
print(f"{'quantity':36s} {'r1':>9s} {'r2':>9s} {'r3a':>9s} {'median':>9s} {'spread':>8s} {'pct':>7s} ready")
for m, v in metrics.items():
    p = v['perRep']
    print(f"{m:36s} {p['r1']:9.3f} {p['r2']:9.3f} {p['r3a']:9.3f} {v['median']:9.3f} {v['spread']:8.3f} {v['spreadPctOfMedian']:7.3f} {v['receiptReady']} pct={v['passesByPct']} abs={v['passesByAbsolute']}")
for im, v in images_out.items():
    print(im, 'loaded>=idle medians', v['loadedGeIdleMedians'], 'each', v['loadedGeIdleEachRep'], 'entry', v['entryProposed'])

with open(CSVOUT, 'w', newline='') as f:
    w = csv.writer(f)
    w.writerow(['section', 'rep', 'apply_id', 'stage_or_metric', 'node_used_mib', 'node_cpu_millicores', 'value', 'unit'])
    for lab, aid in REPS:
        for s in STAGES:
            st = per_rep[lab]['stages'][s]
            w.writerow(['stage', lab, aid, s, st['nodeUsedMiBMedian'], st['nodeCpuMillicores'], '', ''])
        for im in IMAGES:
            for stt in ['idle', 'loaded']:
                for k, unit in [('memoryRssMiB', 'MiB'), ('cpuMillicores', 'millicores')]:
                    w.writerow([im, lab, aid, f'{im}.{stt}.{k}', '', '', C[lab]['images'][im][stt][k], unit])
    for m, v in metrics.items():
        unit = 'MiB' if v['kind'] == 'memory' else 'millicores'
        w.writerow(['median', 'median', '', m, '', '', v['median'], unit])
        w.writerow(['spread', 'max-min', '', m, '', '', v['spread'], unit])
