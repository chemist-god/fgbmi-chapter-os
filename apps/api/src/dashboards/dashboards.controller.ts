import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { DashboardsService } from './dashboards.service';
import { AnyAuthenticated, CurrentActor, RequirePermission } from '../policy/decorators';
import type { Actor } from '../policy/policy';

/** One call per dashboard; widgets the caller may not see are left out (RBAC §3). */
@ApiTags('dashboards')
@Controller('dashboards')
export class DashboardsController {
  constructor(private readonly dashboards: DashboardsService) {}

  @Get('executive')
  @RequirePermission('dashboard.executive')
  executive(@CurrentActor() actor: Actor) {
    return this.dashboards.executive(actor);
  }

  @Get('membership')
  @RequirePermission('dashboard.membership')
  membership(@CurrentActor() actor: Actor) {
    return this.dashboards.membership(actor);
  }

  @Get('finance')
  @RequirePermission('dashboard.finance')
  finance(@CurrentActor() actor: Actor) {
    return this.dashboards.financeDashboard(actor);
  }

  /** The caller's own dues, attendance, tickets, tasks and follow-ups. */
  @Get('me')
  @AnyAuthenticated()
  me(@CurrentActor() actor: Actor) {
    return this.dashboards.me(actor);
  }
}
