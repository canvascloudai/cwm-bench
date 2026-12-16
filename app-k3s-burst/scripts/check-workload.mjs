#!/usr/bin/env node
// Shape check for app-k3s-burst/workload.json. Correctness only: it never
// runs the workload and never measures anything. A pending file (nulls) is
// accepted here; the node startup script and the server refuse it.
import { readFileSync } from 'node:fs';

const doc = JSON.parse(readFileSync(new URL('../workload.json', import.meta.url), 'utf8'));
const problems = [];
const want = {
  job: ['PLAN_NODES', 'JOB_MEM_MIB', 'JOB_CPU_ROUNDS', 'JOB_WAIT_S', 'JOB_APPLY_MEM_MIB', 'JOB_APPLY_CPU_ROUNDS', 'JOB_CONCURRENCY', 'QUEUE_LIMIT'],
  pod: ['memoryRequestMiB', 'memoryLimitMiB', 'cpuRequestMilli', 'cpuLimitMilli'],
  'pod.readiness': ['periodS', 'timeoutS', 'failureThreshold'],
  'pod.liveness': ['periodS', 'timeoutS', 'failureThreshold'],
  probe: ['intervalS', 'timeoutS'],
};
const at = (path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), doc);
let pending = 0;
for (const [path, keys] of Object.entries(want)) {
  const obj = at(path);
  if (!obj || typeof obj !== 'object') { problems.push(`missing ${path}`); continue; }
  for (const key of keys) {
    if (!(key in obj)) problems.push(`missing ${path}.${key}`);
    else if (obj[key] === null) pending += 1;
    else if (!Number.isInteger(obj[key]) || obj[key] < 0) problems.push(`${path}.${key} must be a non-negative integer or null`);
  }
}
if (!['pending', 'frozen'].includes(doc.status)) problems.push('status must be pending or frozen');
if (doc.status === 'frozen' && pending > 0) problems.push(`status is frozen but ${pending} value(s) are null`);
if (doc.probe && Number.isInteger(doc.probe.intervalS) && Number.isInteger(doc.probe.timeoutS) && doc.probe.timeoutS >= doc.probe.intervalS) {
  problems.push('probe.timeoutS must be less than probe.intervalS');
}
if (!/^docker\.io\/library\/node:20\.[0-9.]+-bookworm-slim@sha256:[0-9a-f]{64}$/.test(String(doc.containerImage))) {
  problems.push('containerImage must be a digest-pinned node:20 bookworm-slim image');
}
if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log(`workload.json ok (status=${doc.status}, pending values=${pending})`);
