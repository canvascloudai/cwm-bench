'use strict';

/*
 * k3s-mem-burst stand-in API (cwm-bench k3s-mem-burst-fit-v1 / k3s-mem-burst-holdout-v1).
 *
 * A single-process control plane that accepts queued memory-holding jobs.
 * Unlike app-k3s-burst (which burns main-thread CPU and triggers liveness-probe
 * restarts), this workload decouples memory exhaustion from event-loop
 * starvation:
 *   - JOB_CPU_ROUNDS and JOB_APPLY_CPU_ROUNDS are 0 in the frozen workload.
 *   - Each accepted job allocates JOB_MEM_MIB bytes via Buffer.allocUnsafeSlow
 *     and touches one byte per 4096-byte page so Linux commits real resident
 *     physical RAM (not lazy zero pages), then holds the buffer for JOB_WAIT_S
 *     using an async timer.
 *   - Job starts yield to the event loop via setTimeout(..., 0) one job at a
 *     time so /healthz and /status stay responsive during simultaneous bursts.
 *   - Once all in-flight jobs drain, post-drain GC (when launched with
 *     node --expose-gc) returns freed backing stores to Linux so node memory
 *     recovers cleanly before the next rung's baseline gate.
 *
 * Routes:
 *   POST /jobs     accept a job (202 + id), or 503 when QUEUE_LIMIT jobs wait
 *   GET  /status   O(1) queue counters. The status probe targets this route
 *   GET  /jobs/log per-job timestamps, read once at the end of a rung
 *   GET  /healthz  liveness / readiness, reports the pinned git SHA
 *   GET  /metrics  process RSS, heap, event-loop delay, queue counters (text)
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
const PAGE = 4096;
const BLOCK = Buffer.alloc(4096, 0x6b);

function hashRounds(rounds, seed) {
  if (rounds <= 0) return Buffer.alloc(0);
  let digest = crypto.createHash('sha256').update(seed).digest();
  for (let i = 0; i < rounds; i += 1) {
    digest = crypto.createHash('sha256').update(digest).update(BLOCK).digest();
  }
  return digest;
}

/** Allocate and touch one byte per 4 KiB page so Linux commits physical RSS. */
function residentBuffer(mib, fill) {
  const buf = Buffer.allocUnsafeSlow(mib * MIB);
  for (let i = 0; i < buf.length; i += PAGE) {
    buf[i] = fill;
  }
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
  const now = options.now || (() => Date.now());
  const gc = options.gc || (typeof global.gc === 'function' ? () => global.gc() : null);
  const queue = [];
  const log = [];
  const counters = { accepted: 0, rejected: 0, started: 0, completed: 0, failed: 0, inFlight: 0 };
  let nextId = 1;
  let pumpScheduled = false;

  async function runJob(job) {
    let plan = buildPlan(constants.PLAN_NODES, constants.JOB_MEM_MIB);
    if (constants.JOB_CPU_ROUNDS > 0) {
      job.digest = hashRounds(constants.JOB_CPU_ROUNDS, `job-${job.id}`).toString('hex').slice(0, 16);
    }
    await sleep(constants.JOB_WAIT_S * 1000);
    let apply = constants.JOB_APPLY_MEM_MIB > 0 ? residentBuffer(constants.JOB_APPLY_MEM_MIB, 0x3c) : null;
    if (constants.JOB_APPLY_CPU_ROUNDS > 0) {
      hashRounds(constants.JOB_APPLY_CPU_ROUNDS, job.digest || `job-${job.id}`);
    }
    for (const node of plan.graph) node.state = 'applied';
    apply = null;
    plan = null;
    return apply === null && plan === null;
  }

  function scheduleDrainGc() {
    if (!gc) return;
    setImmediate(() => {
      if (counters.inFlight === 0 && queue.length === 0) {
        gc();
        setImmediate(() => {
          if (counters.inFlight === 0 && queue.length === 0) gc();
        });
      }
    });
  }

  function schedulePump() {
    if (pumpScheduled) return;
    pumpScheduled = true;
    setTimeout(pumpOne, 0);
  }

  function pumpOne() {
    pumpScheduled = false;
    if (counters.inFlight >= constants.JOB_CONCURRENCY || queue.length === 0) return;
    const job = queue.shift();
    job.startedAt = now();
    counters.inFlight += 1;
    counters.started += 1;
    runJob(job)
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
        if (queue.length > 0) {
          schedulePump();
        } else if (counters.inFlight === 0) {
          scheduleDrainGc();
        }
      });
    if (counters.inFlight < constants.JOB_CONCURRENCY && queue.length > 0) {
      schedulePump();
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
    schedulePump();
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

module.exports = { REQUIRED, readConstants, createApp, hashRounds, residentBuffer, startServer };

if (require.main === module) {
  try {
    startServer();
  } catch (err) {
    process.stderr.write(`${err.code || 'ERROR'}: ${err.message}\n`);
    process.exit(1);
  }
}
