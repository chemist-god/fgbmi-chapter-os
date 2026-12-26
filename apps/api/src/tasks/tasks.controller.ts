import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  taskAssigneesSchema,
  TaskAssigneesInput,
  taskCommentSchema,
  TaskCommentInput,
  taskCreateSchema,
  TaskCreateInput,
  taskListQuery,
  TaskListQuery,
  taskStatusSchema,
  TaskStatusInput,
  taskSummaryQuery,
  TaskSummaryQuery,
  taskUpdateSchema,
  TaskUpdateInput,
} from '@chapter-os/shared';
import { TasksService } from './tasks.service';
import { ApiZodBody, ApiZodQuery, ZBody, ZQuery } from '../common/zod';
import { AnyAuthenticated, CurrentActor, RequirePermission } from '../policy/decorators';
import type { Actor } from '../policy/policy';

const Id = () => Param('id', ParseUUIDPipe);

/**
 * Tasks (DL-048). Reads and work on a task are open to any login because the service checks
 * the record: managers of the task's unit subtree (tasks.manage) or its assignees.
 */
@ApiTags('tasks')
@Controller('tasks')
export class TasksController {
  constructor(private readonly tasks: TasksService) {}

  @Get()
  @AnyAuthenticated()
  @ApiZodQuery(taskListQuery)
  list(@CurrentActor() actor: Actor, @ZQuery(taskListQuery) q: TaskListQuery) {
    return this.tasks.list(actor, q);
  }

  @Get('summary')
  @RequirePermission('tasks.manage')
  @ApiZodQuery(taskSummaryQuery)
  summary(@CurrentActor() actor: Actor, @ZQuery(taskSummaryQuery) q: TaskSummaryQuery) {
    return this.tasks.summary(actor, q.unitId);
  }

  @Get(':id')
  @AnyAuthenticated()
  get(@CurrentActor() actor: Actor, @Id() id: string) {
    return this.tasks.get(actor, id);
  }

  @Post()
  @RequirePermission('tasks.manage')
  @ApiZodBody(taskCreateSchema)
  create(@CurrentActor() actor: Actor, @ZBody(taskCreateSchema) body: TaskCreateInput) {
    return this.tasks.create(actor, body);
  }

  @Patch(':id')
  @RequirePermission('tasks.manage')
  @ApiZodBody(taskUpdateSchema)
  update(
    @CurrentActor() actor: Actor,
    @Id() id: string,
    @ZBody(taskUpdateSchema) body: TaskUpdateInput,
  ) {
    return this.tasks.update(actor, id, body);
  }

  @Put(':id/assignees')
  @RequirePermission('tasks.manage')
  @ApiZodBody(taskAssigneesSchema)
  setAssignees(
    @CurrentActor() actor: Actor,
    @Id() id: string,
    @ZBody(taskAssigneesSchema) body: TaskAssigneesInput,
  ) {
    return this.tasks.setAssignees(actor, id, body);
  }

  @Post(':id/status')
  @HttpCode(200)
  @AnyAuthenticated()
  @ApiZodBody(taskStatusSchema)
  status(
    @CurrentActor() actor: Actor,
    @Id() id: string,
    @ZBody(taskStatusSchema) body: TaskStatusInput,
  ) {
    return this.tasks.changeStatus(actor, id, body);
  }

  @Get(':id/updates')
  @AnyAuthenticated()
  updates(@CurrentActor() actor: Actor, @Id() id: string) {
    return this.tasks.updates(actor, id);
  }

  @Post(':id/updates')
  @AnyAuthenticated()
  @ApiZodBody(taskCommentSchema)
  comment(
    @CurrentActor() actor: Actor,
    @Id() id: string,
    @ZBody(taskCommentSchema) body: TaskCommentInput,
  ) {
    return this.tasks.comment(actor, id, body);
  }
}
