import { Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiQuery, ApiTags } from '@nestjs/swagger';
import {
  assignmentCreateSchema,
  AssignmentCreateInput,
  assignmentEndSchema,
  AssignmentEndInput,
  unitCreateSchema,
  UnitCreateInput,
  unitUpdateSchema,
  UnitUpdateInput,
} from '@chapter-os/shared';
import { UnitsService } from './units.service';
import { ApiZodBody, ZBody } from '../common/zod';
import { CurrentActor, RequirePermission } from '../policy/decorators';
import type { Actor } from '../policy/policy';

@ApiTags('units')
@Controller()
export class UnitsController {
  constructor(private readonly units: UnitsService) {}

  @Get('units/tree')
  @RequirePermission('units.read')
  tree(@CurrentActor() actor: Actor) {
    return this.units.tree(actor);
  }

  @Post('units')
  @RequirePermission('units.manage')
  @ApiZodBody(unitCreateSchema)
  create(@CurrentActor() actor: Actor, @ZBody(unitCreateSchema) body: UnitCreateInput) {
    return this.units.create(actor, body);
  }

  @Patch('units/:id')
  @RequirePermission('units.manage')
  @ApiZodBody(unitUpdateSchema)
  update(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @ZBody(unitUpdateSchema) body: UnitUpdateInput,
  ) {
    return this.units.update(actor, id, body);
  }

  @Get('units/:id/assignments')
  @RequirePermission('units.read')
  @ApiQuery({ name: 'subtree', required: false, enum: ['true', 'false'] })
  assignments(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('subtree') subtree?: string,
  ) {
    return this.units.assignments(actor, id, subtree === 'true');
  }

  @Post('units/:id/assignments')
  @RequirePermission('units.manage')
  @ApiZodBody(assignmentCreateSchema)
  assign(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @ZBody(assignmentCreateSchema) body: AssignmentCreateInput,
  ) {
    return this.units.assign(actor, id, body);
  }

  @Patch('assignments/:id')
  @RequirePermission('units.manage')
  @ApiZodBody(assignmentEndSchema)
  end(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @ZBody(assignmentEndSchema) body: AssignmentEndInput,
  ) {
    return this.units.endAssignment(actor, id, body.endDate);
  }

  @Get('roles')
  @RequirePermission('roles.read')
  roles(@CurrentActor() actor: Actor) {
    return this.units.roles(actor);
  }
}
