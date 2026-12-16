// k3s-burst-fit-v1 / k3s-burst-holdout-v1 burst driver and status probe.
//
// One rung = a probe-only baseline, then N POST /jobs released at once at t0,
// then the scored window, then a fixed recovery window. The probe GETs /status
// through Traefik once every PROBE_INTERVAL_S with client timeout
// PROBE_TIMEOUT_S for the whole rung. N, the interval and the timeout come
// from the environment (the frozen values in app-k3s-burst/workload.json and
// the scenario key); nothing has a default. There are no k6 thresholds; every outcome is
// a result. Raw samples are kept and every statistic is recomputed offline.
import http from 'k6/http';
import exec from 'k6/execution';
import { Counter, Gauge, Trend } from 'k6/metrics';

export const BASELINE_S = 120;
export const SCORED_S = 600;
export const RECOVERY_S = 600;
const K6_TIMEOUT_ERROR = 1050;

function required(name) {
  const raw = __ENV[name];
  if (raw === undefined || raw === '') throw new Error(`${name} is required (no default)`);
  return raw;
}

function positiveInt(name) {
  const value = Number(required(name));
  if (!Number.isInteger(value) || value <= 0) throw new Error(`${name} must be a positive integer`);
  return value;
}

const TARGET = required('TARGET').replace(/\/+$/, '');
const SCENARIO = required('SCENARIO');
const BURST_N = positiveInt('BURST_N');
const PROBE_INTERVAL_S = positiveInt('PROBE_INTERVAL_S');
const PROBE_TIMEOUT_S = positiveInt('PROBE_TIMEOUT_S');
if (PROBE_TIMEOUT_S >= PROBE_INTERVAL_S) throw new Error('PROBE_TIMEOUT_S must be less than PROBE_INTERVAL_S');
if (!new RegExp(`^k3s-burst-(fit|holdout)-${BURST_N}$`).test(SCENARIO)) {
  throw new Error(`SCENARIO ${SCENARIO} does not match BURST_N=${BURST_N}`);
}

const probeVus = Math.ceil(PROBE_TIMEOUT_S / PROBE_INTERVAL_S) + 1;

export const options = {
  discardResponseBodies: false,
  scenarios: {
    probe: {
      executor: 'constant-arrival-rate',
      exec: 'probe',
      rate: 1,
      timeUnit: `${PROBE_INTERVAL_S}s`,
      duration: `${BASELINE_S + SCORED_S + RECOVERY_S}s`,
      preAllocatedVUs: probeVus,
      maxVUs: probeVus + 2,
      tags: { cwm_role: 'probe', scenario_key: SCENARIO },
    },
    burst: {
      executor: 'per-vu-iterations',
      exec: 'burst',
      vus: BURST_N,
      iterations: 1,
      startTime: `${BASELINE_S}s`,
      maxDuration: '120s',
      tags: { cwm_role: 'burst', scenario_key: SCENARIO },
    },
  },
};

const probeTimeouts = new Counter('k3s_probe_timeouts');
const probeNon2xx = new Counter('k3s_probe_non2xx');
const probeOkDuration = new Trend('k3s_probe_ok_duration', true);
const burstAccepted = new Counter('k3s_burst_accepted');
const burstRejected = new Counter('k3s_burst_rejected');
const burstOther = new Counter('k3s_burst_other');
const jobsCompleted = new Gauge('k3s_jobs_completed');
const jobsFailed = new Gauge('k3s_jobs_failed');
const jobsQueued = new Gauge('k3s_jobs_queued');
const jobsInFlight = new Gauge('k3s_jobs_in_flight');

function phase() {
  const elapsedS = exec.instance.currentTestRunDuration / 1000;
  if (elapsedS < BASELINE_S) return 'baseline';
  if (elapsedS < BASELINE_S + SCORED_S) return 'scored';
  return 'recovery';
}

export function probe() {
  const tags = { cwm_role: 'probe', phase: phase() };
  const res = http.get(`${TARGET}/status`, { timeout: `${PROBE_TIMEOUT_S}s`, tags });
  if (res.status === 0 && res.error_code === K6_TIMEOUT_ERROR) {
    probeTimeouts.add(1, tags);
    return;
  }
  if (res.status < 200 || res.status > 299) {
    probeNon2xx.add(1, { ...tags, status: String(res.status), error_code: String(res.error_code || 0) });
    return;
  }
  probeOkDuration.add(res.timings.duration, tags);
  try {
    const body = res.json();
    jobsCompleted.add(body.completed, tags);
    jobsFailed.add(body.failed, tags);
    jobsQueued.add(body.queued, tags);
    jobsInFlight.add(body.inFlight, tags);
  } catch (err) {
    probeNon2xx.add(1, { ...tags, status: 'unparseable', error_code: '0' });
  }
}

export function burst() {
  const tags = { cwm_role: 'burst' };
  const res = http.post(`${TARGET}/jobs`, '{}', {
    headers: { 'content-type': 'application/json' },
    timeout: '60s',
    tags,
  });
  if (res.status === 202) burstAccepted.add(1, tags);
  else if (res.status === 503) burstRejected.add(1, tags);
  else burstOther.add(1, { ...tags, status: String(res.status), error_code: String(res.error_code || 0) });
}
