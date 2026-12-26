import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { JwtModule } from '@nestjs/jwt';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { config } from './common/config';
import { PrismaModule } from './prisma/prisma.module';
import { PolicyModule } from './policy/policy.module';
import { AuthGuard } from './policy/auth.guard';
import { AuditModule } from './audit/audit.module';
import { AuthModule } from './auth/auth.module';
import { TenancyModule } from './tenancy/tenancy.module';
import { UnitsModule } from './units/units.module';
import { MembersModule } from './members/members.module';
import { CardsModule } from './cards/cards.module';
import { ImportsModule } from './imports/imports.module';
import { SubscriptionsModule } from './subscriptions/subscriptions.module';
import { MeetingsModule } from './meetings/meetings.module';
import { AttendanceModule } from './attendance/attendance.module';
import { FilesModule } from './files/files.module';
import { SettingsModule } from './settings/settings.module';
import { ReportsModule } from './reports/reports.module';
import { BreakfastModule } from './breakfast/breakfast.module';
import { FollowUpsModule } from './follow-ups/follow-ups.module';
import { TasksModule } from './tasks/tasks.module';
import { FinanceModule } from './finance/finance.module';
import { DashboardsModule } from './dashboards/dashboards.module';
import { AnnouncementsModule } from './announcements/announcements.module';
import { RetentionModule } from './retention/retention.module';
import { HealthController } from './health.controller';

@Module({
  imports: [
    JwtModule.registerAsync({ global: true, useFactory: () => ({ secret: config.jwtSecret }) }),
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 300 }]),
    EventEmitterModule.forRoot(),
    PrismaModule,
    PolicyModule,
    AuditModule,
    // Domain modules (modular monolith). Each owns its tables and talks to others via services.
    AuthModule,
    TenancyModule,
    SettingsModule,
    FilesModule,
    UnitsModule,
    MembersModule,
    CardsModule,
    ImportsModule,
    SubscriptionsModule,
    MeetingsModule,
    AttendanceModule,
    BreakfastModule,
    FollowUpsModule,
    TasksModule,
    FinanceModule,
    DashboardsModule,
    AnnouncementsModule,
    RetentionModule,
    ReportsModule,
  ],
  controllers: [HealthController],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
})
export class AppModule {}
