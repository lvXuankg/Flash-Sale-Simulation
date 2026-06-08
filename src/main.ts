import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { AppModule } from './app.module';
import { MetricsService } from './metrics/metrics.service';
import 'dotenv/config';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
    }),
  );

  // Allow the port to be re-used immediately after shutdown
  // Required for preStop hook to re-bind quickly on restart
  const server = app.getHttpServer();
  server.closeAllConnections();

  // HTTP metrics middleware — auto-instrument every request
  app.use((req: any, res: any, next: any) => {
    const metrics = app.get(MetricsService);
    const start = Date.now();
    const path = req.route?.path ?? req.url ?? '/';
    const method = req.method ?? 'GET';
    metrics.ordersInFlight.inc();

    res.on('finish', () => {
      const duration = (Date.now() - start) / 1000;
      metrics.httpRequestsTotal.inc({
        method,
        route: path,
        status_code: res.statusCode,
      });
      metrics.httpRequestDuration.observe(
        { method, route: path, status_code: res.statusCode },
        duration,
      );
      metrics.ordersInFlight.dec();
    });

    next();
  });

  // Graceful shutdown: drain in-flight requests before exiting
  const signals: NodeJS.Signals[] = ['SIGTERM', 'SIGINT'];
  for (const sig of signals) {
    process.on(sig, async (signal) => {
      console.log(`[${signal}] Received — closing connections gracefully...`);
      try {
        await app.close();
        console.log('[NestJS] Server closed cleanly.');
        process.exit(0);
      } catch (err) {
        console.error('[NestJS] Error during shutdown:', err);
        process.exit(1);
      }
    });
  }

  await app.listen(process.env.PORT ?? 3000);
}
bootstrap();
