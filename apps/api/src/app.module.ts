import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { PrismaModule } from './prisma/prisma.module.js';
import { CommonModule } from './common/common.module.js';
import { WebhooksModule } from './common/webhooks.module.js';
import { AuthGuard, PermissionsGuard } from './common/auth.guards.js';
import { AuthModule } from './auth/auth.module.js';
import { LeadsModule } from './leads/leads.module.js';
import { TelecallingModule } from './telecalling/telecalling.module.js';
import { CustomersModule } from './customers/customers.module.js';
import { AgentsModule } from './agents/agents.module.js';
import { DocumentsModule } from './documents/documents.module.js';
import { ProvidersModule } from './providers/providers.module.js';
import { QuotationsModule } from './quotations/quotations.module.js';
import { FinanceModule } from './finance/finance.module.js';
import { PoliciesModule } from './policies/policies.module.js';
import { RenewalsModule } from './renewals/renewals.module.js';
import { ClaimsModule } from './claims/claims.module.js';
import { ImportsModule } from './imports/imports.module.js';
import { CommunicationsModule } from './communications/communications.module.js';
import { DashboardModule } from './dashboard/dashboard.module.js';
import { AdminModule } from './admin/admin.module.js';
import { CasesModule } from './cases/cases.module.js';

@Module({
  imports: [
    ThrottlerModule.forRoot([{ ttl: 60000, limit: 180 }]),
    PrismaModule,
    CommonModule,
    WebhooksModule,
    AuthModule,
    CasesModule,
    LeadsModule,
    TelecallingModule,
    CustomersModule,
    AgentsModule,
    DocumentsModule,
    ProvidersModule,
    QuotationsModule,
    FinanceModule,
    PoliciesModule,
    RenewalsModule,
    ClaimsModule,
    ImportsModule,
    CommunicationsModule,
    DashboardModule,
    AdminModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
  ],
})
export class AppModule {}
