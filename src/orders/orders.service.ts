import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { MetricsService } from '../metrics/metrics.service';
import { CreateOrderDto } from './dto/createOrder.dto';

@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly metrics: MetricsService,
  ) {}

  async create(dto: CreateOrderDto) {
    try {
      const order = await this.prisma.order.create({
        data: {
          userId: dto.userId,
          productId: dto.productId,
          quantity: dto.quantity,
          price: dto.price,
        },
      });
      this.metrics.ordersCreatedTotal.inc({ status: 'success' });
      return order;
    } catch (err) {
      this.metrics.ordersFailedTotal.inc();
      throw err;
    }
  }

  async findAll() {
    return this.prisma.order.findMany({ orderBy: { createdAt: 'desc' } });
  }

  async findOne(id: string) {
    return this.prisma.order.findUnique({ where: { id } });
  }

  async getStats() {
    const [total, success, failed] = await Promise.all([
      this.prisma.order.count(),
      this.prisma.order.count({ where: { status: 'success' } }),
      this.prisma.order.count({ where: { status: 'failed' } }),
    ]);
    return { total, success, failed };
  }
}
