// cwm-bench k8s-footprint-wave1 LiteLLM loaded-stage load.
// Constant arrival rate (default 10 requests/s) of fixed chat completion
// requests to LiteLLM on the node through Traefik (TARGET=http://<node ip>),
// for WARMUP_S + WINDOW_S seconds (defaults 60 + 600). LiteLLM forwards each
// request to the fixed-response stub upstream on the driver VM.
import http from 'k6/http';
import { check } from 'k6';

const RATE = Number(__ENV.RATE || 10);
const WARMUP_S = Number(__ENV.WARMUP_S || 60);
const WINDOW_S = Number(__ENV.WINDOW_S || 600);
const TARGET = __ENV.TARGET;

export const options = {
  scenarios: {
    litellm_loaded: {
      executor: 'constant-arrival-rate',
      rate: RATE,
      timeUnit: '1s',
      duration: `${WARMUP_S + WINDOW_S}s`,
      preAllocatedVUs: 20,
      maxVUs: 60,
    },
  },
  thresholds: {
    checks: ['rate>0.99'],
  },
  summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max', 'count'],
};

const BODY = JSON.stringify({
  model: 'cwm-stub',
  messages: [{ role: 'user', content: 'cwm footprint wave1 fixed prompt' }],
});
const PARAMS = { headers: { 'Content-Type': 'application/json' }, timeout: '30s' };

export default function () {
  const res = http.post(`${TARGET}/v1/chat/completions`, BODY, PARAMS);
  check(res, {
    'status 200': (r) => r.status === 200,
    'stub reply': (r) => typeof r.body === 'string' && r.body.includes('cloud world model footprint'),
  });
}
