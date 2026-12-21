// Synthetic, offline fixtures for the k3s-burst harness tests and dry run.
// Every number here is invented to exercise code paths. None is a
// measurement, an estimate or a prediction of the workload.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const SYNTH_SHA = '0123456789abcdef0123456789abcdef01234567';
export const SYNTH_T0 = 1798200000;
export const SYNTH_PROJECT = 'cwm-example-proj';
export const WORKLOAD_SHA256 = createHash('sha256')
  .update(readFileSync(path.join(ROOT, 'app-k3s-burst', 'workload.json'), 'utf8')).digest('hex');

const SAMPLE_FIELDS = [
  'ts', 'mem_total_kib', 'mem_available_kib', 'mem_free_kib', 'buffers_kib', 'cached_kib',
  'swap_used_kib', 'cpu_user', 'cpu_nice', 'cpu_system', 'cpu_idle', 'cpu_iowait', 'cpu_irq',
  'cpu_softirq', 'cpu_steal', 'procs_running', 'procs_blocked', 'load1',
  'psi_cpu_some_avg10', 'psi_cpu_some_total_us', 'psi_cpu_full_avg10', 'psi_cpu_full_total_us',
  'psi_mem_some_avg10', 'psi_mem_some_total_us', 'psi_mem_full_avg10', 'psi_mem_full_total_us',
  'pod_uid', 'pod_mem_current_bytes', 'pod_mem_peak_bytes', 'pod_oom_kill',
];

const iso = (s) => new Date(Math.round(s * 1000)).toISOString();
const b64gz = (text) => gzipSync(Buffer.from(text)).toString('base64');

export function k3sOutputs({ testId, machineType = 'e2-medium', sha = SYNTH_SHA, zone = 'us-central1-c', harness = 'gcp-k3s' }) {
  const arm = machineType === 'e2-medium' ? 'med' : 'std2';
  const v = (value) => ({ value });
  return JSON.stringify({
    project_id: v(SYNTH_PROJECT),
    region: v('us-central1'),
    zone: v(zone),
    node_name: v(`cwm-k3s-node-${testId}`.slice(0, 60)),
    driver_name: v(`cwm-k3s-driver-${testId}`.slice(0, 60)),
    node_instance_id: v('1000000000000000001'),
    node_internal_ip: v('10.80.0.2'),
    topology_declaration: v({
      cloud: 'gcp', harness, region: 'us-central1', zone, campaign: testId.split('-v1-')[0] + '-v1',
      arm, machine_type: machineType, driver_machine_type: 'e2-standard-2', node_count: 1,
      load_balancer: 'none', database: 'none', k3s_version: 'v1.37.3+k3s1', k6_version: 'v0.54.0',
      app_source_git_ref: sha, test_id: testId,
    }),
  });
}

export function makeK3sRaw({ burstN, t0 = SYNTH_T0, driverBusyPct = 20, oom = false, probeTimeouts = 1, sha = SYNTH_SHA, testId = 'synthetic' } = {}) {
  const k6 = [];
  const point = (metric, time, value, tags) => k6.push(JSON.stringify({ type: 'Point', metric, data: { time: iso(time), value, tags } }));
  let timeoutsLeft = probeTimeouts;
  let completed = 0;
  for (let i = 0; i < 132; i += 1) {
    const start = t0 - 120 + i * 10;
    const off = start - t0;
    const phase = off < 0 ? 'baseline' : off < 600 ? 'scored' : 'recovery';
    const tags = { cwm_role: 'probe', scenario_key: 'synthetic', phase };
    if (phase === 'scored' && off >= 20 && timeoutsLeft > 0) {
      timeoutsLeft -= 1;
      point('http_req_duration', start + 5, 5000, { ...tags, status: '0', error_code: '1050' });
      point('k3s_probe_timeouts', start + 5, 1, tags);
      continue;
    }
    const dur = phase === 'scored' && off < 60 ? 400 + off * 10 : 12 + (i % 5);
    point('http_req_duration', start + dur / 1000, dur, { ...tags, status: '200' });
    point('k3s_probe_ok_duration', start + dur / 1000, dur, tags);
    if (phase !== 'baseline') {
      completed = Math.min(burstN, Math.max(0, Math.floor((off - 25) / 2)));
      point('k3s_jobs_completed', start + dur / 1000, completed, tags);
    }
  }
  for (let j = 0; j < burstN; j += 1) {
    const dur = 20 + j;
    point('http_req_duration', t0 + dur / 1000 + j * 0.0005, dur, { cwm_role: 'burst', scenario_key: 'synthetic', status: '202' });
  }
  const jobs = [];
  for (let j = 1; j <= burstN; j += 1) {
    const q = Math.round((t0 + 0.01) * 1000) + j;
    jobs.push({ id: j, queuedAt: q, startedAt: q + 2, completedAt: q + 30000 + j * 100, failedAt: null });
  }
  const rows = [SAMPLE_FIELDS.join(',')];
  const pods = [];
  const cpu = { user: 0, idle: 0, steal: 0 };
  let peak = 0;
  const uid = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
  for (let ts = t0 - 400; ts < t0 + 1300; ts += 1) {
    const off = ts - t0;
    const burst = off >= 0 && off < 300;
    const usedKib = 1000 * 1024 + (burst ? Math.round(600 * 1024 * Math.sin(Math.PI * off / 300)) : 0);
    const podCur = (80 + (burst ? 520 * Math.sin(Math.PI * off / 300) : 0)) * 1048576;
    peak = Math.max(peak, Math.round(podCur));
    cpu.user += burst ? 140 : 18;
    cpu.idle += burst ? 58 : 181;
    cpu.steal += 1;
    const oomKill = oom && off >= 100 ? 1 : 0;
    const row = {
      ts: ts.toFixed(3), mem_total_kib: 4015000, mem_available_kib: 4015000 - usedKib,
      mem_free_kib: 2000000, buffers_kib: 1000, cached_kib: 500000, swap_used_kib: 0,
      cpu_user: cpu.user, cpu_nice: 0, cpu_system: 0, cpu_idle: cpu.idle, cpu_iowait: 0, cpu_irq: 0,
      cpu_softirq: 0, cpu_steal: cpu.steal, procs_running: burst ? 3 : 1, procs_blocked: 0, load1: burst ? 1.5 : 0.1,
      psi_cpu_some_avg10: burst ? 12.5 : 0.1, psi_cpu_some_total_us: 1, psi_cpu_full_avg10: 0, psi_cpu_full_total_us: 1,
      psi_mem_some_avg10: 0, psi_mem_some_total_us: 1, psi_mem_full_avg10: 0, psi_mem_full_total_us: 1,
      pod_uid: uid, pod_mem_current_bytes: Math.round(podCur), pod_mem_peak_bytes: peak, pod_oom_kill: oomKill,
    };
    rows.push(SAMPLE_FIELDS.map((key) => row[key]).join(','));
    if (off % 5 === 0) {
      const restarted = oom && off >= 100;
      pods.push(JSON.stringify({ ts, pod: { uid, name: 'k3s-burst-x', phase: 'Running', ready: true,
        restartCount: restarted ? 1 : 0, lastTerminatedReason: restarted ? 'OOMKilled' : null,
        lastTerminatedExitCode: restarted ? 137 : null, lastTerminatedAt: null } }));
    }
  }
  const driverCpu = ['ts,busy,total'];
  let busy = 0;
  let total = 0;
  for (let ts = t0 - 200; ts < t0 + 1300; ts += 1) {
    busy += driverBusyPct * 2;
    total += 200;
    driverCpu.push(`${ts.toFixed(3)},${busy},${total}`);
  }
  const kernel = oom ? [`${t0 + 100} Memory cgroup out of memory: Killed process 4242 (node)`] : [];
  const events = oom ? [{ ts: t0 + 100, reason: 'OOMKilling', type: 'Warning', namespace: null, kind: 'Node', name: 'cwm-k3s-node', count: 1, message: 'synthetic' }] : [];
  const ready = { gitSha: sha, testId, k3sVersion: 'k3s version v1.37.3+k3s1 (synthetic)', kernel: '6.1.0-synthetic',
    osRelease: { ID: 'debian', VERSION_ID: '12' }, cgroupV2: true, containerImageId: 'docker.io/library/node@sha256:synthetic' };
  return {
    driverFiles: {
      'k6.json.gz': gzipSync(Buffer.from(`${k6.join('\n')}\n`)).toString('base64'),
      'jobs.json': b64gz(JSON.stringify({ clock: 'epoch_ms', jobs })),
      'metrics-end.txt': b64gz('process_rss_bytes 1\nevent_loop_delay_p99_ms 12.345\nevent_loop_delay_max_ms 40.000\n'),
      'driver-cpu.csv': b64gz(`${driverCpu.join('\n')}\n`),
      'exit.code': b64gz('0\n'),
      started_at: b64gz(`${iso(t0 - 121)}\n`),
      completed_at: b64gz(`${iso(t0 + 1201)}\n`),
      'identity.json': b64gz('{}\n'),
    },
    nodeFiles: {
      'samples.csv': b64gz(`${rows.join('\n')}\n`),
      'pods.jsonl': b64gz(`${pods.join('\n')}\n`),
      'kernel-oom.log': b64gz(kernel.length ? `${kernel.join('\n')}\n` : ''),
      'events.json': b64gz(JSON.stringify(events)),
      'ready.json': b64gz(JSON.stringify(ready)),
    },
  };
}

const wrap = (obj) => `---K3S_JSON---\n${JSON.stringify(obj)}\n---END_K3S_JSON---\n`;

// A gcloud stand-in that answers the harness's ssh and Monitoring calls.
export function createK3sGcloudMock({ burstN, sha = SYNTH_SHA, readyFailures = 0, baselineGate = [], driverBusyPct = 20, oom = false, nodeUsedMiB = 1000, testId = 'synthetic', workloadSha256 = WORKLOAD_SHA256 } = {}) {
  const calls = [];
  let readyCalls = 0;
  let gateCalls = 0;
  const raw = makeK3sRaw({ burstN, driverBusyPct, oom, sha, testId });
  async function runGcloud(args) {
    if (args[0] === 'monitoring') {
      calls.push({ kind: 'monitoring', filter: args.find((a) => a.startsWith('--filter=')) });
      return { code: 0, stdout: JSON.stringify([{ resource: { labels: { instance_id: '1' } }, points: [{ value: { doubleValue: 0.25 } }] }]), stderr: '' };
    }
    if (args[0] !== 'compute' || args[1] !== 'ssh') throw new Error(`unexpected gcloud call ${args.slice(0, 3).join(' ')}`);
    const vm = args[2].includes('-driver-') ? 'driver' : 'node';
    const command = args[args.indexOf('--command') + 1];
    if (command.includes('ADAPTER_K3S_K6_START')) {
      calls.push({ kind: 'k6-start', vm, command });
      return { code: 0, stdout: 'ADAPTER_K6_STARTED pid=1\n', stderr: '' };
    }
    if (command.includes('ADAPTER_K3S_K6_STATUS')) {
      calls.push({ kind: 'k6-status', vm });
      return { code: 0, stdout: 'ADAPTER_K6_COMPLETE exit=0\n', stderr: '' };
    }
    const sub = (command.match(/cwm-k3s-remote\.py '([a-z-]+)'/) || [])[1];
    calls.push({ kind: sub, vm, command });
    switch (sub) {
      case 'node-ready': {
        readyCalls += 1;
        const ok = readyCalls > readyFailures;
        return { code: 0, stdout: wrap({ nodeReady: ok, traefikReady: true, appPods: 1, pod: { ready: ok, restartCount: 0, gitSha: sha },
          samplerActive: true, readyInfo: { gitSha: sha }, memory: { usedMiBMedian30s: 1000, memTotalMiB: 3920.9, samples: 30 }, k3sServiceRestarts: 0 }), stderr: '' };
      }
      case 'driver-gate': {
        const seconds = Number((command.match(/driver-gate' '(\d+)'/) || [])[1]);
        let ok = true;
        if (seconds === 120) {
          ok = baselineGate[gateCalls] !== false;
          gateCalls += 1;
        }
        return { code: 0, stdout: wrap({ ok, attempts: seconds === 120 ? 12 : 60, failures: ok ? 0 : 1, healthGitSha: sha, workloadSha256 }), stderr: '' };
      }
      case 'node-restart':
        return { code: 0, stdout: wrap({ ok: true, restartedAt: SYNTH_T0 }), stderr: '' };
      case 'node-memory':
        return { code: 0, stdout: wrap({ memory: { usedMiBMedian30s: nodeUsedMiB, memTotalMiB: 3920.9, samples: 30 } }), stderr: '' };
      case 'driver-fetch':
        return { code: 0, stdout: wrap({ files: raw.driverFiles }), stderr: '' };
      case 'node-fetch':
        return { code: 0, stdout: wrap({ files: raw.nodeFiles, kernelLogSource: 'journalctl -k', k3sServiceRestarts: 0 }), stderr: '' };
      default:
        throw new Error(`unexpected remote subcommand ${sub}`);
    }
  }
  return { runGcloud, calls };
}
