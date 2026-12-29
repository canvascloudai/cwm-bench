"""Offline scorer for k8s-footprint-wave1.2.

Applies the preregistered aggregation and receipt-readiness rule
(../../PREREGISTRATION.md, "Aggregation and receipt readiness") to the
committed collects/ of this directory, and cross-checks each collect against
the pinned reducer's output committed under raw/<apply id>/<run id>/reduced/.

Usage: python3 score.py [scores-out.json] [measured-out.csv]
Defaults overwrite scores.json and measured.csv in this directory.
"""
import json, glob, os, statistics, csv, hashlib, sys

HERE = os.path.dirname(os.path.abspath(__file__))
BASE = HERE
REPS = [('r1', 'k8s-footprint-wave1-r1-std2-20261229'),
        ('r2', 'k8s-footprint-wave1-r2-std2-20261228'),
        ('r3', 'k8s-footprint-wave1-r3-std2-20261228')]
STAGES = ['bare-os', 'stock-k3s', 'argo-cd', 'litellm-idle', 'litellm-loaded']

C = {lab: json.load(open(f'{BASE}/collects/{aid}.collect.json'))['run'] for lab, aid in REPS}

per_rep = {}
for lab, aid in REPS:
    c = C[lab]
    rc = json.load(open(f'{BASE}/raw/{aid}/{aid}-k8s-footprint-wave1/reduced/apply.json'))
    stages = {}
    for s in STAGES:
        sc = c['stageCollects'][s]
        row = {
            'nodeUsedMiBMedian': sc['node']['usedMiBMedian'],
            'nodeCpuMillicores': sc['node']['cpuMillicores'],
            'cpuStealPct': sc['node']['cpuStealPct'],
            'windowSeconds': sc['windowSeconds'],
            'samples': sc['samples'],
            'sampleCoverage': sc['sampleCoverage'],
            'restartsInWindow': sc['podHealth']['restartsInWindow'],
            'preWindowMaxRestartCount': sc['podHealth']['preWindowMaxRestartCount'],
            'maxRestartCount': sc['podHealth']['maxRestartCount'],
            'podsNotReady': sc['podHealth']['podsNotReady'],
            'stageValid': sc['validity']['valid'],
        }
        if 'litellm' in sc:
            row['litellm'] = sc['litellm']
        stages[s] = row
    per_rep[lab] = {
        'applyId': aid,
        'rep': c['rep'],
        'replacement': c['replacement'],
        'zone': c['zone'],
        'measurementSha': c['measurementSha'],
        'adapterVersion': c['adapterVersion'],
        'scenario': c['scenario'],
        'stages': stages,
        'components': c['components'],
        'litellm': {'idle': c['litellm']['idle'], 'loaded': c['litellm']['loaded']},
        'loadedStage': c['loadedStage'],
        'pins': c['pins'],
        'covariates': c['covariates'],
        'validity': c['validity'],
        'kernelOomLines': c['kernelOomLines'],
        'recomputedReducerAgrees': (
            rc['components'] == c['components'] and rc['litellm'] == c['litellm']
            and all(rc['stageSummaries'][s]['node'] == c['stageCollects'][s]['node'] for s in STAGES)
            and rc['validity']['valid'] == c['validity']['valid']),
    }

def q(kind, fn):
    vals = {lab: fn(C[lab]) for lab, _ in REPS}
    v = list(vals.values())
    med = round(statistics.median(v), 3)
    spread = round(max(v) - min(v), 3)
    absol = 16 if kind == 'memory' else 20
    by_pct = spread <= 0.10 * med
    by_abs = spread <= absol
    return {
        'kind': kind, 'perRep': vals, 'median': med, 'min': min(v), 'max': max(v),
        'spread': spread, 'spreadPctOfMedian': round(spread / med * 100, 3),
        'tenPctOfMedian': round(0.10 * med, 3), 'absoluteAllowance': absol,
        'passesByPct': by_pct, 'passesByAbsolute': by_abs,
        'receiptReady': by_pct or by_abs,
    }

metrics = {
    'k3s.memoryMiB': q('memory', lambda c: c['components']['k3s']['memoryMiB']),
    'k3s.cpuMillicores': q('cpu', lambda c: c['components']['k3s']['cpuMillicores']),
    'argo-cd.memoryMiB': q('memory', lambda c: c['components']['argo-cd']['memoryMiB']),
    'argo-cd.cpuMillicores': q('cpu', lambda c: c['components']['argo-cd']['cpuMillicores']),
    'litellm.idle.memoryRssMiB': q('memory', lambda c: c['litellm']['idle']['memoryRssMiB']),
    'litellm.idle.cpuMillicores': q('cpu', lambda c: c['litellm']['idle']['cpuMillicores']),
    'litellm.loaded.memoryRssMiB': q('memory', lambda c: c['litellm']['loaded']['memoryRssMiB']),
    'litellm.loaded.cpuMillicores': q('cpu', lambda c: c['litellm']['loaded']['cpuMillicores']),
}
all_valid = all(C[l]['validity']['valid'] is True for l, _ in REPS)
loaded_ge_idle = metrics['litellm.loaded.memoryRssMiB']['median'] >= metrics['litellm.idle.memoryRssMiB']['median']
loaded_ge_idle_each = all(C[l]['litellm']['loaded']['memoryRssMiB'] >= C[l]['litellm']['idle']['memoryRssMiB'] for l, _ in REPS)

M = {k: v['median'] for k, v in metrics.items()}
proposed = {
    'k3s': {
        'kind': 'component', 'component': 'k3s',
        'covers': 'Stock single-node K3s v1.37.3+k3s1 server with its default bundled system pods, excluding the bare OS',
        'excludesNodeReservation': True,
        'cpuMillicores': M['k3s.cpuMillicores'], 'memoryMiB': M['k3s.memoryMiB'],
        'receiptId': 'k8s-footprint-wave1-k3s-<YYYYMMDD>', 'measuredVersion': 'v1.37.3+k3s1',
        'measuredAt': '<YYYY-MM-DD>',
    },
    'argo-cd': {
        'kind': 'component', 'component': 'argo-cd',
        'covers': 'Default Argo CD v3.6.7 install (including dex and redis), excluding K3s and the bare OS',
        'excludesNodeReservation': True,
        'cpuMillicores': M['argo-cd.cpuMillicores'], 'memoryMiB': M['argo-cd.memoryMiB'],
        'receiptId': 'k8s-footprint-wave1-argo-cd-<YYYYMMDD>', 'measuredVersion': 'v3.6.7',
        'measuredAt': '<YYYY-MM-DD>',
    },
    'litellm': {
        'kind': 'image', 'repository': 'docker.io/litellm/litellm',
        'measuredDigest': 'sha256:be859705e1b49f799f86802aa8a0408cbe1c559b9d6c91dc2ddcf48a93ba0cc9',
        'idle': {'memoryRssMiB': M['litellm.idle.memoryRssMiB'], 'cpuMillicores': M['litellm.idle.cpuMillicores']},
        'loaded': {'memoryRssMiB': M['litellm.loaded.memoryRssMiB'], 'cpuMillicores': M['litellm.loaded.cpuMillicores']},
        'receiptId': 'k8s-footprint-wave1-litellm-<YYYYMMDD>', 'measuredVersion': 'v1.115.1',
        'measuredAt': '<YYYY-MM-DD>',
    },
}
entry_ready = {
    'k3s': all_valid and metrics['k3s.memoryMiB']['receiptReady'] and metrics['k3s.cpuMillicores']['receiptReady'],
    'argo-cd': all_valid and metrics['argo-cd.memoryMiB']['receiptReady'] and metrics['argo-cd.cpuMillicores']['receiptReady'],
    'litellm': all_valid and loaded_ge_idle and all(metrics[k]['receiptReady'] for k in metrics if k.startswith('litellm')),
}

scores = {
    'campaign': 'k8s-footprint-wave1.2',
    'scenarioKey': 'k8s-footprint-wave1',
    'preregMergeCommit': 'dd3547d88d1053712e72ece6bbd1b64281fed9bb',
    'measurementPin': '2f9d23611fc4ce40334bb94ccc79f86b432be957',
    'archives': {
        'collects': {'sha256': hashlib.sha256(open(f'{BASE}/archives/k8s-footprint-wave1-2-collects.tar.gz', 'rb').read()).hexdigest(),
                     'runnerSha256': 'f64373fc7d5f9263e01f03f781011db670297e526c0c363d741358000aa4c485'},
        'fullRedacted': {'sha256': hashlib.sha256(open(f'{BASE}/archives/k8s-footprint-wave1-2-full-redacted.tar.gz', 'rb').read()).hexdigest(),
                         'runnerSha256': 'ded2912894352300715a6b57a59a37a175569cd068cb23004e612a049fb5aed3'},
    },
    'rules': {
        'catalogValue': 'median of the 3 valid reps, per quantity',
        'receiptReady': 'all 3 reps valid AND spread (max-min) <= 10% of the median, OR spread <= 16 MiB (memory) / 20 millicores (CPU)',
        'litellmConstraint': 'loaded.memoryRssMiB >= idle.memoryRssMiB (medians)',
        'rounding': 'prereg states none; values kept at the reducer precision of 3 decimals',
    },
    'perRep': per_rep,
    'metrics': metrics,
    'allRepsValid': all_valid,
    'litellmLoadedGeIdleMedians': loaded_ge_idle,
    'litellmLoadedGeIdleEachRep': loaded_ge_idle_each,
    'entryReceiptReady': entry_ready,
    'proposedCatalogEntries': proposed,
    'proposedEntryNotes': {
        'covers': 'covers text is drafted from the prereg stage descriptions; the schema requires it (1-300 chars) but neither prereg nor schema fixes the wording',
        'receiptDate': 'prereg receipt ids are k8s-footprint-wave1-<target>-<YYYYMMDD> without defining the date; r2/r3 ran on 2026-12-28 UTC and r1 on 2026-12-29 UTC (campaign completed 2026-12-29 01:23 UTC = 2026-12-28 20:23 ET)',
        'coveredImages': 'optional schema field, not proposed',
    },
}
OUT = sys.argv[1] if len(sys.argv) > 1 else f'{BASE}/scores.json'
CSVOUT = sys.argv[2] if len(sys.argv) > 2 else f'{BASE}/measured.csv'
json.dump(scores, open(OUT, 'w'), indent=2)
print(json.dumps({'allRepsValid': all_valid, 'entryReceiptReady': entry_ready, 'agree': {l: per_rep[l]['recomputedReducerAgrees'] for l, _ in REPS}}, indent=1))

with open(CSVOUT, 'w', newline='') as f:
    w = csv.writer(f)
    w.writerow(['section', 'rep', 'apply_id', 'stage_or_metric', 'node_used_mib', 'node_cpu_millicores', 'value', 'unit'])
    for lab, aid in REPS:
        for s in STAGES:
            st = per_rep[lab]['stages'][s]
            w.writerow(['stage', lab, aid, s, st['nodeUsedMiBMedian'], st['nodeCpuMillicores'], '', ''])
        for comp in ['k3s', 'argo-cd']:
            for k, unit in [('memoryMiB', 'MiB'), ('cpuMillicores', 'millicores')]:
                w.writerow(['delta', lab, aid, f'{comp}.{k}', '', '', C[lab]['components'][comp][k], unit])
        for stt in ['idle', 'loaded']:
            for k, unit in [('memoryRssMiB', 'MiB'), ('cpuMillicores', 'millicores')]:
                w.writerow(['litellm', lab, aid, f'litellm.{stt}.{k}', '', '', C[lab]['litellm'][stt][k], unit])
    for m, v in metrics.items():
        unit = 'MiB' if v['kind'] == 'memory' else 'millicores'
        w.writerow(['median', 'median', '', m, '', '', v['median'], unit])
        w.writerow(['spread', 'max-min', '', m, '', '', v['spread'], unit])
