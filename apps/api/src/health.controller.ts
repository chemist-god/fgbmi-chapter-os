import { Controller, Get, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { Response } from 'express';
import { PrismaService } from './prisma/prisma.service';
import { Public } from './policy/decorators';

@ApiTags('ops')
@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @Public()
  @SkipThrottle()
  /** 503 without a database, so the host's health check stops sending traffic here. */
  async health(@Res({ passthrough: true }) res: Response) {
    let db = false;
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      db = true;
    } catch {
      db = false;
    }
    if (!db) res.status(503);
    return { status: db ? 'ok' : 'degraded', db, time: new Date().toISOString() };
  }
}
