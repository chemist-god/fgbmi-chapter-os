import {
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiQuery, ApiTags } from '@nestjs/swagger';
import {
  followUpCreateSchema,
  FollowUpCreateInput,
  followUpListQuery,
  FollowUpListQuery,
  followUpProgressSchema,
  FollowUpProgressInput,
  followUpUpdateSchema,
  FollowUpUpdateInput,
} from '@chapter-os/shared';
import { FollowUpsService } from './follow-ups.service';
import { ApiZodBody, ApiZodQuery, ZBody, ZQuery } from '../common/zod';
import { AnyAuthenticated, CurrentActor, RequirePermission } from '../policy/decorators';
import type { Actor } from '../policy/policy';

const Id = () => Param('id', ParseUUIDPipe);

/**
 * Follow-ups (DL-047). Reads are open to any login because the service scopes them: "mine" to
 * the assignee, "all" to follow_ups.read (chapter-wide) or follow_ups.manage (unit subtree).
 */
@ApiTags('follow-ups')
@Controller('follow-ups')
export class FollowUpsController {
  constructor(private readonly followUps: FollowUpsService) {}

  @Get()
  @AnyAuthenticated()
  @ApiZodQuery(followUpListQuery)
  list(@CurrentActor() actor: Actor, @ZQuery(followUpListQuery) q: FollowUpListQuery) {
    return this.followUps.list(actor, q);
  }

  @Get('suggestions')
  @RequirePermission('follow_ups.manage')
  suggestions(@CurrentActor() actor: Actor) {
    return this.followUps.suggestions(actor);
  }

  @Get('assignees')
  @RequirePermission('follow_ups.manage')
  @ApiQuery({ name: 'unitId', required: false })
  assignees(
    @CurrentActor() actor: Actor,
    @Query('unitId', new ParseUUIDPipe({ optional: true })) unitId?: string,
  ) {
    return this.followUps.assignees(actor, unitId);
  }

  @Get(':id')
  @AnyAuthenticated()
  get(@CurrentActor() actor: Actor, @Id() id: string) {
    return this.followUps.get(actor, id);
  }

  @Post()
  @RequirePermission('follow_ups.manage')
  @ApiZodBody(followUpCreateSchema)
  create(@CurrentActor() actor: Actor, @ZBody(followUpCreateSchema) body: FollowUpCreateInput) {
    return this.followUps.create(actor, body);
  }

  @Patch(':id')
  @RequirePermission('follow_ups.manage')
  @ApiZodBody(followUpUpdateSchema)
  update(
    @CurrentActor() actor: Actor,
    @Id() id: string,
    @ZBody(followUpUpdateSchema) body: FollowUpUpdateInput,
  ) {
    return this.followUps.update(actor, id, body);
  }

  @Post(':id/progress')
  @HttpCode(200)
  @AnyAuthenticated()
  @ApiZodBody(followUpProgressSchema)
  progress(
    @CurrentActor() actor: Actor,
    @Id() id: string,
    @ZBody(followUpProgressSchema) body: FollowUpProgressInput,
  ) {
    return this.followUps.progress(actor, id, body);
  }
}
