import { Injectable, OnModuleInit } from '@nestjs/common';
import {
  Counter,
  Histogram,
  Gauge,
  collectDefaultMetrics,
  Registry,
} from 'prom-client';

@Injectable()
export class MetricsService implements OnModuleInit {
  private readonly registry: Registry;

  readonly httpRequestsTotal: Counter<string>;
  readonly httpRequestDuration: Histogram<string>;
  readonly ordersCreatedTotal: Counter<string>;
  readonly ordersFailedTotal: Counter<string>;
  readonly activePodsGauge: Gauge<string>;
  readonly hpaReplicasGauge: Gauge<string>;
  readonly ordersInFlight: Gauge<string>;
  readonly scalingLagSeconds: Gauge<string>;
  readonly scalingGapPending: Gauge<string>;
  readonly scalingLagHistogram: Histogram<string>;

  private lastDesiredReplicas: number | null = null;
  private lastScaleEventTimestamp: number | null = null;

  constructor() {
    this.registry = new Registry();

    this.httpRequestsTotal = new Counter({
      name: 'http_requests_total',
      help: 'Total number of HTTP requests',
      labelNames: ['method', 'route', 'status_code'],
      registers: [this.registry],
    });

    this.httpRequestDuration = new Histogram({
      name: 'http_request_duration_seconds',
      help: 'Duration of HTTP requests in seconds',
      labelNames: ['method', 'route', 'status_code'],
      buckets: [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
      registers: [this.registry],
    });

    this.ordersCreatedTotal = new Counter({
      name: 'orders_created_total',
      help: 'Total number of orders created',
      labelNames: ['status'],
      registers: [this.registry],
    });

    this.ordersFailedTotal = new Counter({
      name: 'orders_failed_total',
      help: 'Total number of failed orders',
      registers: [this.registry],
    });

    this.activePodsGauge = new Gauge({
      name: 'hpa_active_pods',
      help: 'Current number of active pods for flash-sale-api',
      registers: [this.registry],
    });

    this.hpaReplicasGauge = new Gauge({
      name: 'hpa_desired_replicas',
      help: 'HPA desired replica count',
      registers: [this.registry],
    });

    this.ordersInFlight = new Gauge({
      name: 'orders_in_flight',
      help: 'Number of orders currently being processed',
      registers: [this.registry],
    });

    this.scalingLagSeconds = new Gauge({
      name: 'hpa_scaling_lag_seconds',
      help: 'Scaling lag: time in seconds since HPA last increased desired replicas (time-based scaling lag)',
      registers: [this.registry],
    });

    this.scalingGapPending = new Gauge({
      name: 'hpa_scaling_gap_pending_pods',
      help: 'Number of pods still pending: desired_replicas - current_replicas (count-based scaling gap)',
      registers: [this.registry],
    });

    this.scalingLagHistogram = new Histogram({
      name: 'hpa_scaling_lag_duration_seconds',
      help: 'Histogram of scaling lag durations (time from HPA decision to pod ready)',
      buckets: [5, 10, 15, 20, 30, 45, 60, 90, 120],
      registers: [this.registry],
    });
  }

  onModuleInit() {
    collectDefaultMetrics({ register: this.registry });
  }

  async getMetrics(): Promise<string> {
    return this.registry.metrics();
  }

  getContentType(): string {
    return this.registry.contentType;
  }

  /**
   * Record HPA scaling metrics.
   * Called on each /metrics scrape.
   *
   * Scaling Lag = time since HPA last increased desired replicas.
   * Scaling Gap = desired - current (count of pending pods).
   */
  recordScalingMetrics(
    desiredReplicas: number,
    currentReplicas: number,
  ): void {
    const gap = Math.max(0, desiredReplicas - currentReplicas);
    this.scalingGapPending.set(gap);

    if (desiredReplicas > (this.lastDesiredReplicas ?? 0)) {
      this.lastDesiredReplicas = desiredReplicas;
      this.lastScaleEventTimestamp = Date.now() / 1000;
    }

    if (this.lastScaleEventTimestamp !== null) {
      const lagSeconds = Date.now() / 1000 - this.lastScaleEventTimestamp;
      this.scalingLagSeconds.set(lagSeconds);
    }

    if (gap === 0 && this.lastScaleEventTimestamp !== null) {
      const completedLag =
        Date.now() / 1000 - this.lastScaleEventTimestamp;
      this.scalingLagHistogram.observe(completedLag);
      this.lastScaleEventTimestamp = null;
    }
  }
}
