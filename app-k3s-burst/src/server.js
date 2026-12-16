'use strict';

/*
 * k3s-burst stand-in API (cwm-bench k3s-burst-fit-v1 / k3s-burst-holdout-v1).
 *
 * A small single-process control plane that accepts queued jobs. The workload
 * is defined only by what each job does (no CPU, memory or latency target
 * anywhere). Every job is identical and deterministic; one job's footprint is
 * what scales with the burst size N.
 *
 * Routes:
 *   POST /jobs     accept a job (202 + id), or 503 when QUEUE_LIMIT jobs wait
 *   GET  /status   O(1) queue counters. The status probe targets this route
 *   GET  /healthz  liveness / readiness, reports the pinned git SHA
 *   GET  /metrics  process RSS, heap, event-loop delay, queue counters (text)
 *
 * Every constant comes from the environment, rendered from
 * app-k3s-burst/workload.json at the pinned commit. A missing or
 * non-integer constant refuses to start; there are no built-in defaults.
 */

const http = require('node:http');
const crypto = require('node:crypto');
const { monitorEventLoopDelay } = require('node:perf_hooks');

const REQUIRED = [
  'PLAN_NODES',
  'JOB_MEM_MIB',
  'JOB_CPU_ROUNDS',
  'JOB_WAIT_S',
  'JOB_APPLY_MEM_MIB',
  'JOB_APPLY_CPU_ROUNDS',
  'JOB_CONCURRENCY',
  'QUEUE_LIMIT',
];

function readConstants(env) {
  const out = {};
  const bad = [];
  for (const name of REQUIRED) {
    const raw = env[name];
    const value = Number(raw);
    if (raw == null || raw === '' || !Number.isInteger(value) || value < 0) bad.push(name);
    else out[name] = value;
  }
  if (out.JOB_CONCURRENCY === 0) bad.push('JOB_CONCURRENCY');
  if (bad.length) {
    const err = new Error(`workload constants missing or invalid: ${bad.join(', ')}`);
    err.code = 'WORKLOAD_CONSTANTS_PENDING';
    throw err;
  }
  return out;
}

const MIB = 1024 * 1024;
const BLOCK = Buffer.alloc(4096, 0x6b);

/** Fixed amount of hashing work. Runs on the main thread on purpose. */
function hashRounds(rounds, seed) {
  let digest = crypto.createHash('sha256').update(seed).digest();
  for (let i = 0; i < rounds; i += 1) {
    digest = crypto.createHash('sha256').update(digest).update(BLOCK).digest();
  }
  return digest;
}

/** Allocate and touch mib MiB so the pages are resident, not just reserved. */
function residentBuffer(mib, fill) {
  const buf = Buffer.allocUnsafe(mib * MIB);
  buf.fill(fill);
  return buf;
}

function buildPlan(nodes, mib) {
  const graph = new Array(nodes);
  for (let i = 0; i < nodes; i += 1) {
    graph[i] = { id: i, name: `node-${i}`, deps: i === 0 ? [] : [i - 1], state: 'planned' };
  }
  return { graph, payload: mib > 0 ? residentBuffer(mib, 0x5a) : null };
}

function createApp(constants, options = {}) {
  const gitSha = options.gitSha || null;
  const sleep = options.sleep || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  // Wall-clock milliseconds for the per-job log only; never part of a job's work.
  const now = options.now || (() => Date.now());
  const queue = [];
  // Per-job timestamps (queued, started, completed or failed), read once at the
  // end of a rung through GET /jobs/log. Bounded by accepted jobs per pod life.
  const log = [];
  const counters = { accepted: 0, rejected: 0, started: 0, completed: 0, failed: 0, inFlight: 0 };
  let nextId = 1;

  async function runJob(job) {
    // 1. Plan: retained object graph plus JOB_MEM_MIB resident bytes.
    let plan = buildPlan(constants.PLAN_NODES, constants.JOB_MEM_MIB);
    // 2. CPU: fixed hashing work on the main thread.
    job.digest = hashRounds(constants.JOB_CPU_ROUNDS, `job-${job.id}`).toString('hex').slice(0, 16);
    // 3. Wait: simulated external API call, plan still held in memory.
    await sleep(constants.JOB_WAIT_S * 1000);
    // 4. Apply: second smaller allocation and hashing work, then release all.
    let apply = constants.JOB_APPLY_MEM_MIB > 0 ? residentBuffer(constants.JOB_APPLY_MEM_MIB, 0x3c) : null;
    hashRounds(constants.JOB_APPLY_CPU_ROUNDS, job.digest);
    for (const node of plan.graph) node.state = 'applied';
    apply = null;
    plan = null;
    return apply === null && plan === null;
  }

  function pump() {
    while (counters.inFlight < constants.JOB_CONCURRENCY && queue.length > 0) {
      const job = queue.shift();
      job.startedAt = now();
      counters.inFlight += 1;
      counters.started += 1;
      Promise.resolve()
        .then(() => runJob(job))
        .then(() => {
          job.completedAt = now();
          counters.completed += 1;
        })
        .catch(() => {
          job.failedAt = now();
          counters.failed += 1;
        })
        .finally(() => {
          counters.inFlight -= 1;
          setImmediate(pump);
        });
    }
  }

  function status() {
    return {
      queued: queue.length,
      inFlight: counters.inFlight,
      accepted: counters.accepted,
      rejected: counters.rejected,
      started: counters.started,
      completed: counters.completed,
      failed: counters.failed,
    };
  }

  function submit() {
    if (queue.length >= constants.QUEUE_LIMIT) {
      counters.rejected += 1;
      return null;
    }
    const job = { id: nextId, queuedAt: now(), startedAt: null, completedAt: null, failedAt: null };
    log.push(job);
    nextId += 1;
    counters.accepted += 1;
    queue.push(job);
    setImmediate(pump);
    return job;
  }

  function jobLog() {
    return log.map((job) => ({
      id: job.id,
      queuedAt: job.queuedAt,
      startedAt: job.startedAt,
      completedAt: job.completedAt,
      failedAt: job.failedAt,
    }));
  }

  return { submit, status, jobLog, gitSha };
}

function startServer(env = process.env) {
  const constants = readConstants(env);
  const app = createApp(constants, { gitSha: env.GIT_SHA || null });
  const delay = monitorEventLoopDelay({ resolution: 10 });
  delay.enable();
  const port = Number(env.PORT || 8080);

  const server = http.createServer((req, res) => {
    const send = (code, body, type = 'application/json') => {
      const text = type === 'application/json' ? JSON.stringify(body) : body;
      res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' });
      res.end(text);
    };
    const url = (req.url || '/').split('?')[0];
    if (req.method === 'POST' && url === '/jobs') {
      req.resume();
      const job = app.submit();
      if (!job) return send(503, { error: 'queue_full' });
      return send(202, { id: job.id });
    }
    if (req.method === 'GET' && url === '/status') return send(200, app.status());
    if (req.method === 'GET' && url === '/jobs/log') return send(200, { clock: 'epoch_ms', jobs: app.jobLog() });
    if (req.method === 'GET' && url === '/healthz') return send(200, { ok: true, gitSha: app.gitSha });
    if (req.method === 'GET' && url === '/metrics') {
      const mem = process.memoryUsage();
      const s = app.status();
      const lines = [
        `process_rss_bytes ${mem.rss}`,
        `process_heap_used_bytes ${mem.heapUsed}`,
        `process_external_bytes ${mem.external}`,
        `process_array_buffers_bytes ${mem.arrayBuffers}`,
        `event_loop_delay_p99_ms ${(delay.percentile(99) / 1e6).toFixed(3)}`,
        `event_loop_delay_max_ms ${(delay.max / 1e6).toFixed(3)}`,
        ...Object.entries(s).map(([k, v]) => `jobs_${k} ${v}`),
      ];
      delay.reset();
      return send(200, `${lines.join('\n')}\n`, 'text/plain');
    }
    return send(404, { error: 'not_found' });
  });
  server.keepAliveTimeout = 65000;
  server.listen(port, '0.0.0.0');
  return server;
}

module.exports = { REQUIRED, readConstants, createApp, hashRounds, startServer };

if (require.main === module) {
  try {
    startServer();
  } catch (err) {
    process.stderr.write(`${err.code || 'ERROR'}: ${err.message}\n`);
    process.exit(1);
  }
}
