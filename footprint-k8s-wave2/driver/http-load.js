// cwm-bench k8s-footprint-wave2 HTTP load for prometheus, grafana and ollama.
// Constant arrival rate: RATE requests per PER_S seconds for DURATION_S seconds.
import http from 'k6/http';
import { check } from 'k6';
import exec from 'k6/execution';

const IMAGE = __ENV.IMAGE;
const TARGET = __ENV.TARGET;
const RATE = Number(__ENV.RATE);
const PER_S = Number(__ENV.PER_S || 1);
const DURATION_S = Number(__ENV.DURATION_S || 660);

const PROM_QUERIES = [
  '/api/v1/query?query=' + encodeURIComponent('sum by (job) (rate(cwm_bench_requests_total[1m]))'),
  '/api/v1/query?query=' + encodeURIComponent('avg by (job) (cwm_bench_value)'),
  '/api/v1/query?query=' + encodeURIComponent('topk(10, cwm_bench_value)'),
  '/api/v1/query?query=' + encodeURIComponent('count(cwm_bench_requests_total)'),
];
const GRAFANA_PATHS = [
  ['/api/dashboards/uid/cwm-bench', 'cwm bench dashboard'],
  ['/api/search?query=cwm', 'cwm-bench'],
  ['/d/cwm-bench/cwm-bench-dashboard', 'Grafana'],
];
const OLLAMA_BODY = JSON.stringify({
  model: 'qwen2.5:0.5b',
  prompt: 'Write a long story about a lighthouse keeper.',
  stream: false,
  keep_alive: -1,
  options: { num_predict: 16, temperature: 0, seed: 42, num_ctx: 2048, num_thread: 1 },
});

export const options = {
  scenarios: {
    load: {
      executor: 'constant-arrival-rate',
      rate: RATE,
      timeUnit: `${PER_S}s`,
      duration: `${DURATION_S}s`,
      preAllocatedVUs: IMAGE === 'ollama' ? 2 : 10,
      maxVUs: IMAGE === 'ollama' ? 4 : 40,
      gracefulStop: '30s',
    },
  },
  thresholds: { checks: ['rate>=0.99'] },
  summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max', 'count'],
};

const GET = { timeout: '30s', tags: { name: IMAGE } };

export default function () {
  const i = exec.scenario.iterationInTest;
  if (IMAGE === 'prometheus') {
    let path = PROM_QUERIES[i % 5];
    if (i % 5 === 4) {
      const end = Math.floor(Date.now() / 1000);
      path = `/api/v1/query_range?start=${end - 300}&end=${end}&step=15&query=` +
        encodeURIComponent('avg by (job) (cwm_bench_value)');
    }
    const res = http.get(TARGET + path, GET);
    check(res, { 'promql ok': (r) => r.status === 200 && r.body.includes('"status":"success"') });
  } else if (IMAGE === 'grafana') {
    const [path, want] = GRAFANA_PATHS[i % 3];
    const res = http.get(TARGET + path, GET);
    check(res, { 'grafana ok': (r) => r.status === 200 && r.body.includes(want) });
  } else if (IMAGE === 'ollama') {
    const res = http.post(TARGET + '/api/generate', OLLAMA_BODY,
      { headers: { 'Content-Type': 'application/json' }, timeout: '60s', tags: { name: IMAGE } });
    check(res, { 'generated': (r) => r.status === 200 && r.json('done') === true && r.json('eval_count') > 0 });
  } else {
    exec.test.abort('unknown IMAGE ' + IMAGE);
  }
}
