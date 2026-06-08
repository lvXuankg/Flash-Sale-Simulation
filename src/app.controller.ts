import { Controller, Get } from '@nestjs/common';
import { AppService } from './app.service';

@Controller()
export class AppController {
  constructor(private readonly appService: AppService) {}

  @Get()
  getHello(): string {
    return this.appService.getHello();
  }

  @Get('stress')
  stress() {
    let sum = 0;
    for (let i = 0; i < 50000000; i++) sum += Math.sqrt(i);
    return { stress: 'cpu-spike', sum };
  }
}
