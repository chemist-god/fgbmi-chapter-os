import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  generateDuesSchema,
  GenerateDuesInput,
  paymentCreateSchema,
  PaymentCreateInput,
  planCreateSchema,
  PlanCreateInput,
  planUpdateSchema,
  PlanUpdateInput,
  reasonSchema,
  ReasonInput,
  subscriptionListQuery,
  SubscriptionListQuery,
} from '@chapter-os/shared';
import { SubscriptionsService } from './subscriptions.service';
import { ApiZodBody, ApiZodQuery, ZBody, ZQuery } from '../common/zod';
import { forbidden } from '../common/errors';
import { AnyAuthenticated, CurrentActor, RequirePermission } from '../policy/decorators';
import type { Actor } from '../policy/policy';

@ApiTags('subscriptions')
@Controller()
export class SubscriptionsController {
  constructor(private readonly subs: SubscriptionsService) {}

  @Get('subscription-plans')
  @RequirePermission('subscriptions.read')
  plans(@CurrentActor() actor: Actor) {
    return this.subs.plans(actor);
  }

  @Post('subscription-plans')
  @RequirePermission('subscription_plans.manage')
  @ApiZodBody(planCreateSchema)
  createPlan(@CurrentActor() actor: Actor, @ZBody(planCreateSchema) body: PlanCreateInput) {
    return this.subs.createPlan(actor, body);
  }

  @Patch('subscription-plans/:id')
  @RequirePermission('subscription_plans.manage')
  @ApiZodBody(planUpdateSchema)
  updatePlan(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @ZBody(planUpdateSchema) body: PlanUpdateInput,
  ) {
    return this.subs.updatePlan(actor, id, body);
  }

  @Post('subscription-plans/:id/generate')
  @HttpCode(200)
  @RequirePermission('subscription_plans.manage')
  @ApiZodBody(generateDuesSchema)
  generate(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @ZBody(generateDuesSchema) body: GenerateDuesInput,
  ) {
    return this.subs.generate(actor, id, body);
  }

  @Get('subscriptions')
  @RequirePermission('subscriptions.read')
  @ApiZodQuery(subscriptionListQuery)
  list(@CurrentActor() actor: Actor, @ZQuery(subscriptionListQuery) q: SubscriptionListQuery) {
    return this.subs.list(actor, q);
  }

  @Get('members/:id/subscriptions')
  @RequirePermission('subscriptions.read')
  forMember(@CurrentActor() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return this.subs.forMember(actor, id);
  }

  @Post('subscriptions/:id/payments')
  @RequirePermission('subscription_payments.record')
  @ApiZodBody(paymentCreateSchema)
  pay(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @ZBody(paymentCreateSchema) body: PaymentCreateInput,
  ) {
    return this.subs.recordPayment(actor, id, body);
  }

  @Post('subscription-payments/:id/void')
  @HttpCode(200)
  @RequirePermission('subscription_payments.void')
  @ApiZodBody(reasonSchema)
  void(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @ZBody(reasonSchema) body: ReasonInput,
  ) {
    return this.subs.voidPayment(actor, id, body.reason);
  }

  @Post('subscription-payments/:id/verify')
  @HttpCode(200)
  @RequirePermission('subscription_payments.verify')
  verify(@CurrentActor() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return this.subs.verifyPayment(actor, id);
  }

  @Post('subscriptions/:id/waive')
  @HttpCode(200)
  @RequirePermission('subscriptions.waive')
  @ApiZodBody(reasonSchema)
  waive(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @ZBody(reasonSchema) body: ReasonInput,
  ) {
    return this.subs.waive(actor, id, body.reason);
  }

  @Get('me/subscriptions')
  @AnyAuthenticated()
  mine(@CurrentActor() actor: Actor) {
    if (!actor.memberId) throw forbidden('Your login is not linked to a member record');
    return this.subs.forMember(actor, actor.memberId);
  }
}
