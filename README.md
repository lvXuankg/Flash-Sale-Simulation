# Flash Sale API

Backend API mô phỏng flash-sale, phục vụ các thí nghiệm cloud-native auto-scaling trên Kubernetes. Hệ thống nhận burst 50,000 requests để đo scaling lag, error rate trong lúc scale, và latency distribution khi pod count thay đổi.

Mục tiêu chính là nghiên cứu hành vi HPA (Horizontal Pod Autoscaler) dưới high-throughput workload — cụ thể là đo khoảng thời gian từ lúc CPU/memory spike cho đến khi pod mới thực sự ready nhận traffic.

---

## Architecture Overview

![Architecture Overview](./assets/architecture.png)

## Technology Stack

| Layer | Technology | Version |
|---|---|---|
| Framework | NestJS | 11.x |
| Language | TypeScript | 5.7.x |
| ORM | Prisma | 7.x |
| Database | PostgreSQL | 16 |
| Metrics | prom-client | 15.x |
| Container | Docker | multi-stage Alpine |
| Orchestration | Kubernetes | HPA v2 |
| Monitoring | Prometheus + Grafana | Operator |
| Load Test | k6 | latest |

---

## Project Structure

```
flash-sale-api/
├── src/
│   ├── main.ts                    # Bootstrap: pipes, middleware, graceful shutdown
│   ├── app.module.ts              # Root module
│   ├── app.controller.ts          # /, /stress endpoints
│   ├── app.service.ts
│   ├── prisma/
│   │   ├── prisma.module.ts      # Global — PrismaService available everywhere
│   │   └── prisma.service.ts     # PrismaPg adapter + pg.Pool lifecycle
│   ├── orders/
│   │   ├── orders.module.ts
│   │   ├── orders.controller.ts   # POST/GET /orders, /orders/:id, /orders/stats
│   │   ├── orders.service.ts       # Prisma + metrics instrumentation
│   │   └── dto/
│   │       └── createOrder.dto.ts  # class-validator DTO
│   ├── health/
│   │   ├── health.module.ts
│   │   ├── health.controller.ts    # GET /health
│   │   └── health.service.ts
│   └── metrics/
│       ├── metrics.module.ts       # Global
│       ├── metrics.controller.ts   # GET /metrics
│       └── metrics.service.ts      # 7 custom Prometheus metrics
├── prisma/
│   ├── schema.prisma              # Order model
│   ├── config.ts
│   └── migrations/                # SQL migrations
├── k8s/
│   ├── deployment.yaml            # Deployment + annotations for Prometheus
│   ├── service.yaml               # LoadBalancer Service
│   ├── hpa.yaml                  # HorizontalPodAutoscaler
│   ├── service-monitor.yaml       # Prometheus Operator ServiceMonitor
│   ├── pvc.yaml                   # PersistentVolumeClaim
│   ├── postgres-statefulset.yaml  # Secret + HeadlessService + StatefulSet
│   ├── grafana-dashboard-configmap.yaml
│   └── grafana-dashboard.json
├── k6-load-test.js               # 50,000 requests / 300s constant-arrival-rate
├── Dockerfile                    # Multi-stage: builder + production (non-root user)
├── docker-compose.yml            # api + postgres services
├── entrypoint.sh                 # Container startup: prisma migrate + node dist/main.js
└── package.json
```

---

## API Endpoints

**GET /** — Trả về chuỗi "Hello World!".

**GET /stress** — CPU spike endpoint. Chạy vòng lặp 50 triệu lần tính sqrt để stress test CPU của pod.

**POST /orders** — Tạo order mới. Nhận payload JSON chứa userId, productId, quantity, price. Trả về 201 với object order hoặc 400 nếu payload không hợp lệ.

**GET /orders** — Trả về danh sách tất cả order, sắp xếp theo thời gian tạo giảm dần.

**GET /orders/stats** — Trả về object chứa ba số: total (tổng số order), success (số order thành công), failed (số order thất bại).

**GET /orders/:id** — Trả về một order cụ thể theo UUID.

**GET /health** — Liveness probe. Trả về `{ status: "ok", timestamp: "..." }`. Dùng bởi Kubernetes readiness/liveness probe.

**GET /metrics** — Prometheus metrics endpoint. Trả về dữ liệu metrics ở Prometheus text format, scrape được bởi Prometheus Operator mỗi 5 giây.

### Create Order

```bash
POST /orders
Content-Type: application/json

{
  "userId": "user-42",
  "productId": "prod-7",
  "quantity": 3,
  "price": 149000
}
```

Response `201`:

```json
{
  "id": "a1b2c3d4-...",
  "userId": "user-42",
  "productId": "prod-7",
  "quantity": 3,
  "price": 149000,
  "status": "pending",
  "createdAt": "2026-06-08T14:30:00.000Z"
}
```

Validation: quantity >= 1, price > 0, all fields required. Requests with invalid payload nhận `400 Bad Request`.

---

## Database Schema

PostgreSQL table `orders`:

| Column | Type | Notes |
|---|---|---|
| `id` | TEXT (UUID) | Primary key, auto-generated |
| `user_id` | TEXT | Customer identifier |
| `product_id` | TEXT | Product identifier |
| `quantity` | INTEGER | Must be >= 1 |
| `price` | DOUBLE PRECISION | Positive decimal |
| `status` | TEXT | Default "pending" |
| `created_at` | TIMESTAMP(3) | Auto-set to now() |

PrismaService dùng `@prisma/adapter-pg` để kết nối trực tiếp với PostgreSQL qua `pg.Pool`, thay vì connection string thuần.

---

## Prometheus Metrics

Metrics endpoint: `GET /metrics` — exposed ở format Prometheus text format.

| Metric | Type | Labels | Purpose |
|---|---|---|---|
| `http_requests_total` | Counter | method, route, status_code | Tổng số HTTP requests |
| `http_request_duration_seconds` | Histogram | method, route, status_code | Phân bố latency (buckets: 1ms → 10s) |
| `orders_created_total` | Counter | status | Số order tạo thành công |
| `orders_failed_total` | Counter | - | Số order thất bại |
| `hpa_active_pods` | Gauge | - | Số pod đang chạy |
| `hpa_desired_replicas` | Gauge | - | Replica count HPA muốn scale tới |
| `orders_in_flight` | Gauge | - | Số request đang xử lý |

Prometheus Operator ServiceMonitor scrape endpoint này mỗi 5 giây. Dữ liệu được visualize trên Grafana dashboard.

---

## Kubernetes Setup

### HPA Behavior

```yaml
minReplicas: 1
maxReplicas: 10
metrics:
  - type: Resource
    resource:
      name: cpu
      target:
        type: Utilization
        averageUtilization: 70
  - type: Resource
    resource:
      name: memory
      target:
        type: AverageValue
        averageValue: 200Mi
behavior:
  scaleUp:
    stabilizationWindowSeconds: 0
    policies:
      - type: Percent
        value: 100
        periodSeconds: 15
  scaleDown:
    stabilizationWindowSeconds: 300
    policies:
      - type: Percent
        value: 50
        periodSeconds: 60
```

Scale up không có stabilization window, nghĩa là HPA phản ứng ngay lập tức khi CPU/memory vượt ngưỡng. Scale down có 5 phút stabilization để tránh thrashing.

### Pod Annotations for Prometheus

```yaml
annotations:
  prometheus.io/scrape: "true"
  prometheus.io/port: "3000"
  prometheus.io/path: "/metrics"
```

Các annotation này cho phép Prometheus scrape trực tiếp pod, cùng với ServiceMonitor scrape qua Service.

### Readiness and Liveness

```yaml
readinessProbe:
  httpGet:
    path: /health
    port: 3000
  initialDelaySeconds: 10
  periodSeconds: 5
livenessProbe:
  httpGet:
    path: /health
    port: 3000
  initialDelaySeconds: 15
  periodSeconds: 10
```

PreStop hook chạy `sleep 5` trước khi container stop, cho phép load balancer drain connections đang in-flight trước khi pod terminate.

---

## Container Design

Dockerfile dùng multi-stage build:

**Stage 1 (builder):** Cài dev dependencies, chạy `prisma generate`, compile TypeScript.

**Stage 2 (production):** Copy built artifacts và `node_modules/.prisma`, tạo non-root user `nestjs`, copy entrypoint script.

Container entrypoint chạy `prisma migrate deploy` trước khi start Node.js, đảm bảo schema migrated trước khi API nhận traffic.

```bash
#!/bin/sh
echo "Running Prisma migrations..."
npx prisma migrate deploy
echo "Starting application..."
exec node dist/src/main.js
```

---

## Load Testing

K6 script gửi 50,000 requests trong 300 giây (~167 requests/giây) với `constant-arrival-rate` executor:

```bash
k6 run k6-load-test.js \
  -e K6_BASE_URL=http://localhost \
  -e K6_PORT=80
```

Thresholds:

- `p(99) latency < 30s`
- `avg latency < 10s`
- `error rate < 15%`

Payload mỗi request chứa userId ngẫu nhiên (0-9999), productId (0-999), quantity (1-10), price (1000-500000).

---

## Getting Started

### Local (Docker Compose)

```bash
docker compose up --build
# API: http://localhost:3000
# Postgres: localhost:5432
```

### Local (Native)

```bash
npm install
npx prisma migrate dev
npm run start:dev
```

### Kubernetes

```bash
kubectl apply -f k8s/postgres-statefulset.yaml
kubectl apply -f k8s/deployment.yaml
kubectl apply -f k8s/service.yaml
kubectl apply -f k8s/hpa.yaml
kubectl apply -f k8s/service-monitor.yaml
kubectl apply -f k8s/grafana-dashboard-configmap.yaml
```

---

## Environment Variables

| Variable | Default | Description |
|---|---|---|
| `DATABASE_URL` | `postgresql://postgres:postgres@localhost:5432/flashsale` | PostgreSQL connection string |
| `PORT` | `3000` | Application listen port |
| `NODE_ENV` | `production` | Runtime environment |
