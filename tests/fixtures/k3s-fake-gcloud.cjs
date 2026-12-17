#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const dir = process.env.FAKE_GCLOUD_DIR;
const args = process.argv.slice(2);
const log = (entry) => fs.appendFileSync(path.join(dir, 'calls.log'), JSON.stringify(entry) + '\n');
if (args[0] === 'monitoring') {
  log({ kind: 'monitoring' });
  process.stdout.write(JSON.stringify([{ resource: { labels: { instance_id: '1' } }, points: [{ value: { doubleValue: 0.25 } }] }]));
  process.exit(0);
}
if (args[0] !== 'compute' || args[1] !== 'ssh') { process.stderr.write('unexpected\n'); process.exit(2); }
const vm = args[2].includes('-driver-') ? 'driver' : 'node';
const command = args[args.indexOf('--command') + 1];
const sub = command.includes('ADAPTER_K3S_K6_START') ? 'k6-start'
  : command.includes('ADAPTER_K3S_K6_STATUS') ? 'k6-status'
  : (command.match(/cwm-k3s-remote\.py '([a-z-]+)'/) || [])[1];
log({ kind: sub, vm });
const planFile = path.join(dir, 'iap-plan.json');
if (fs.existsSync(planFile)) {
  const plan = JSON.parse(fs.readFileSync(planFile, 'utf8'));
  const key = sub + ':' + vm;
  if (plan[key] && plan[key].length) {
    const code = plan[key].shift();
    fs.writeFileSync(planFile, JSON.stringify(plan));
    if (code) {
      const text = code === 4047 ? "4047: 'Failed to lookup instance'" : code === 4003 ? "4003: 'failed to connect to backend'" : null;
      process.stderr.write('Using private SSH key to log in.\n');
      if (text) process.stderr.write('ERROR: [0] Error during local connection to [stdin]: Error while connecting [' + text + '].\n');
      else process.stderr.write(String(code) + '\n');
      process.exit(255);
    }
  }
}
const raw = JSON.parse(fs.readFileSync(path.join(dir, 'raw.json'), 'utf8'));
const sha = fs.readFileSync(path.join(dir, 'sha'), 'utf8').trim();
const wrap = (o) => '---K3S_JSON---\n' + JSON.stringify(o) + '\n---END_K3S_JSON---\n';
const out = (s) => { process.stdout.write(s); process.exit(0); };
switch (sub) {
  case 'k6-start': return out('ADAPTER_K6_STARTED pid=1\n');
  case 'k6-status': return out('ADAPTER_K6_COMPLETE exit=0\n');
  case 'node-ready': return out(wrap({ nodeReady: true, traefikReady: true, appPods: 1, pod: { ready: true, restartCount: 0, gitSha: sha },
    samplerActive: true, readyInfo: { gitSha: sha }, memory: { usedMiBMedian30s: 1000, memTotalMiB: 3920.9, samples: 30 }, k3sServiceRestarts: 0 }));
  case 'driver-gate': {
    const seconds = Number((command.match(/driver-gate' '(\d+)'/) || [])[1]);
    return out(wrap({ ok: true, attempts: seconds === 120 ? 12 : 60, failures: 0, healthGitSha: sha, workloadSha256: fs.readFileSync(path.join(dir, 'workload.sha'), 'utf8').trim() }));
  }
  case 'node-restart': return out(wrap({ ok: true }));
  case 'node-memory': return out(wrap({ memory: { usedMiBMedian30s: 1000, memTotalMiB: 3920.9, samples: 30 } }));
  case 'driver-fetch':
    if (fs.existsSync(path.join(dir, 'fetch-fails'))) {
      process.stdout.write(wrap({ files: raw.driverFiles }));
      process.stderr.write('ssh failed\n');
      process.exit(255);
    }
    return out('Warning: a gcloud notice\n' + wrap({ files: raw.driverFiles }));
  case 'node-fetch': return out(wrap({ files: raw.nodeFiles, kernelLogSource: 'journalctl -k', k3sServiceRestarts: 0 }));
  default: process.stderr.write('unknown subcommand\n'); process.exit(2);
}
