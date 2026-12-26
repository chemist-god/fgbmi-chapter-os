import { Controller, Delete, Get, Param, ParseUUIDPipe, Post, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import {
  absenteesQuery,
  AbsenteesQuery,
  attendanceBatchSchema,
  AttendanceBatchInput,
  checkInByCardSchema,
  CheckInByCardInput,
  checkInSchema,
  CheckInInput,
  heatmapQuery,
  HeatmapQuery,
  trendQuery,
  TrendQuery,
} from '@chapter-os/shared';
import { AttendanceService } from './attendance.service';
import { ApiZodBody, ApiZodQuery, ZBody, ZQuery } from '../common/zod';
import { forbidden } from '../common/errors';
import { AnyAuthenticated, CurrentActor, RequirePermission } from '../policy/decorators';
import type { Actor } from '../policy/policy';

@ApiTags('attendance')
@Controller()
export class AttendanceController {
  constructor(private readonly attendance: AttendanceService) {}

  @Get('meetings/:id/attendance')
  @RequirePermission('attendance.read')
  list(@CurrentActor() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return this.attendance.list(actor, id);
  }

  /** 201 when a record is created or restored; 200 when it already existed (idempotent). */
  @Post('meetings/:id/attendance')
  @RequirePermission('attendance.record')
  @ApiZodBody(checkInSchema)
  async checkIn(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @ZBody(checkInSchema) body: CheckInInput,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.attendance.checkIn(actor, id, body);
    res.status(result.status === 'existing' ? 200 : 201);
    return result;
  }

  @Post('meetings/:id/attendance/scan')
  @RequirePermission('attendance.record')
  @ApiZodBody(checkInByCardSchema)
  async scan(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @ZBody(checkInByCardSchema) body: CheckInByCardInput,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.attendance.checkInByCard(
      actor,
      id,
      body.qrToken,
      body.idempotencyKey,
    );
    res.status(result.status === 'existing' ? 200 : 201);
    return result;
  }

  @Post('attendance/batch')
  @RequirePermission('attendance.record')
  @ApiZodBody(attendanceBatchSchema)
  batch(@CurrentActor() actor: Actor, @ZBody(attendanceBatchSchema) body: AttendanceBatchInput) {
    return this.attendance.batch(actor, body);
  }

  @Delete('attendance/:id')
  @RequirePermission('attendance.delete')
  remove(@CurrentActor() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return this.attendance.remove(actor, id);
  }

  @Get('analytics/attendance/trend')
  @RequirePermission('analytics.attendance')
  @ApiZodQuery(trendQuery)
  trend(@CurrentActor() actor: Actor, @ZQuery(trendQuery) q: TrendQuery) {
    return this.attendance.trend(actor, q);
  }

  @Get('analytics/attendance/absentees')
  @RequirePermission('analytics.attendance')
  @ApiZodQuery(absenteesQuery)
  absentees(@CurrentActor() actor: Actor, @ZQuery(absenteesQuery) q: AbsenteesQuery) {
    return this.attendance.absentees(actor, q.consecutive);
  }

  @Get('members/:id/attendance/heatmap')
  @RequirePermission('attendance.read')
  @ApiZodQuery(heatmapQuery)
  heatmap(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @ZQuery(heatmapQuery) q: HeatmapQuery,
  ) {
    return this.attendance.heatmap(actor, id, q.year);
  }

  @Get('me/attendance/heatmap')
  @AnyAuthenticated()
  @ApiZodQuery(heatmapQuery)
  myHeatmap(@CurrentActor() actor: Actor, @ZQuery(heatmapQuery) q: HeatmapQuery) {
    if (!actor.memberId) throw forbidden('Your login is not linked to a member record');
    return this.attendance.heatmap(actor, actor.memberId, q.year);
  }
}
