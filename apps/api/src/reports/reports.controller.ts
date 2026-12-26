import { Controller, Get, Header, Param, Query } from '@nestjs/common';
import { ApiQuery, ApiTags } from '@nestjs/swagger';
import { ReportsService } from './reports.service';
import { AnyAuthenticated, CurrentActor } from '../policy/decorators';
import type { Actor } from '../policy/policy';

/**
 * Reports declare their own permission (REPORTS in @chapter-os/shared); the service checks it,
 * so these routes only require a login. An actor without the permission gets 403.
 */
@ApiTags('reports')
@Controller('reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get()
  @AnyAuthenticated()
  catalogue(@CurrentActor() actor: Actor) {
    return this.reports.catalogue(actor);
  }

  @Get(':key')
  @AnyAuthenticated()
  @Header('Cache-Control', 'private, no-store')
  @ApiQuery({ name: 'format', required: false, enum: ['json', 'csv', 'xlsx'] })
  run(
    @CurrentActor() actor: Actor,
    @Param('key') key: string,
    @Query() query: Record<string, unknown>,
  ) {
    return this.reports.run(actor, key, query);
  }
}
