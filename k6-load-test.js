/**
 * Flash Sale Simulator — k6 Load Test
 *
 * 50,000 requests over 300 seconds (~167 req/s)
 * Run: k6 run k6-load-test.js
 * JSON output: k6 run k6-load-test.js --out json=results.json
 */

import http from 'k6/http';
import { check } from 'k6';
import { Rate, Counter, Trend } from 'k6/metrics';

const BASE_URL = __ENV.K6_BASE_URL || 'http://localhost';
const PORT = __ENV.K6_PORT || 80;
const TARGET_URL = `${BASE_URL}:${PORT}`;

const errorRate = new Rate('errors');
const orderCreated = new Counter('orders_created');
const orderLatency = new Trend('order_latency');

const TOTAL_REQUESTS = 50_000;
const BURST_DURATION = '300s';
const RATE_PER_SEC = Math.ceil(TOTAL_REQUESTS / 300);

export const options = {
    discardResponseBodies: true,

    scenarios: {
        flash_sale_burst: {
            executor: 'constant-arrival-rate',
            rate: RATE_PER_SEC,
            timeUnit: '1s',
            duration: BURST_DURATION,
            preAllocatedVUs: 50,
            maxVUs: 200,
            gracefulStop: '0s',
        },
    },

    thresholds: {
        http_req_duration: ['p(99)<30000', 'avg<10000'],
        errors: ['rate<0.15'],
    },

    noConnectionReuse: false,
};

export function setup() {
    return { startTime: Date.now(), targetRequests: TOTAL_REQUESTS };
}

export default function (data) {
    const payload = JSON.stringify({
        userId: `user-${Math.floor(Math.random() * 10_000)}`,
        productId: `prod-${Math.floor(Math.random() * 1_000)}`,
        quantity: Math.floor(Math.random() * 10) + 1,
        price: Math.floor(Math.random() * 500_000) + 1_000,
    });
    const params = {
        headers: { 'Content-Type': 'application/json' },
    };

    const t0 = Date.now();
    const res = http.post(`${TARGET_URL}/orders`, payload, params);
    orderLatency.add(Date.now() - t0);

    if (check(res, { 'order created': (r) => r.status === 200 || r.status === 201 })) {
        orderCreated.add(1);
    } else {
        errorRate.add(1);
    }
}

export function handleSummary(data) {
    const durationSec = (data.state?.testRunDurationMs ?? 0) / 1000;

    const httpReqs = data.metrics?.http_reqs?.values ?? {};
    const total = httpReqs.count ?? 0;
    const rps = durationSec > 0 ? total / durationSec : 0;

    const failedRate = (data.metrics?.http_req_failed?.values?.rate ?? 0) * 100;

    const httpDur = data.metrics?.http_req_duration?.values ?? {};
    const p99 = (httpDur['p(99)'] ?? httpDur.p99 ?? httpDur['p(99).1'] ?? 0) / 1000;
    const avg = (httpDur.avg ?? 0) / 1000;

    return {
        stdout: `
${'='.repeat(55)}
  Flash Sale Simulator — k6 Load Test Results
${'='.repeat(55)}
  Target Requests : ${TOTAL_REQUESTS.toLocaleString()}
  Sent Requests   : ${total.toLocaleString()}
  Duration        : ${durationSec.toFixed(2)}s
  Request Rate    : ${rps.toFixed(0)} req/s
  P99 Latency     : ${p99.toFixed(3)}s
  Avg Latency     : ${avg.toFixed(3)}s
  Error Rate      : ${failedRate.toFixed(2)}%
${'='.repeat(55)}
`,
    };
}
