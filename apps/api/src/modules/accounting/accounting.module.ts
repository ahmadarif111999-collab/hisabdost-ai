import { IntelligenceController, IntelligenceService } from './intelligence';
import { BankReviewController, BankReviewService } from './bank-review';
import { ImportController } from './imports';
import { WorkspaceSearch } from './workspace-search';
import { ManagementReports, ReportsController } from './management-reports';
import { CommercialNotesController, CommercialNotesService } from './commercial-notes';
import { CommercialOrdersController, CommercialOrdersService } from './commercial-orders';
import { InvoicesModule } from '../invoices/invoices.module';
import { CommercialPurchasesController } from './commercial-purchases.controller';
import { CommercialPurchasesService } from './commercial-purchases.service';
import { PartySubledgersController } from './party-subledgers.controller';
import { PartySubledgersService } from './party-subledgers.service';
import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';

import { PrismaModule } from '../../prisma/prisma.module';

import { BusinessesModule } from '../businesses/businesses.module';

import { PeriodsModule } from '../periods/periods.module';

import { ReferenceNumbersModule } from '../reference-numbers/reference-numbers.module';

import { AccountingController } from './accounting.controller';

import { AccountingViewsController } from './accounting-views.controller';

import { AccountingReportingController } from './accounting-reporting.controller';

import { FinancialStatementsController } from './financial-statements.controller';

import { XlsxExportController } from './xlsx-export.controller';

import { AccountingService } from './accounting.service';

import { AccountingViewsService } from './accounting-views.service';

import { AccountingReportingService } from './accounting-reporting.service';

import { FinancialStatementsService } from './financial-statements.service';

import { XlsxExportService } from './xlsx-export.service';

import { ReportApprovalService } from './report-approval.service';

@Module({
  imports: [
    InvoicesModule,
    AuthModule,
    PrismaModule,
    BusinessesModule,
    PeriodsModule,
    ReferenceNumbersModule,
  ],

  controllers: [
    IntelligenceController,
    BankReviewController,
    ImportController,
    WorkspaceSearch,
    ReportsController,
    CommercialNotesController,
    CommercialOrdersController,
    AccountingController,
    CommercialPurchasesController,
    PartySubledgersController,
    AccountingViewsController,
    AccountingReportingController,
    FinancialStatementsController,
    XlsxExportController,
  ],

  providers: [
    IntelligenceService,
    BankReviewService,
    ManagementReports,
    CommercialNotesService,
    CommercialOrdersService,
    AccountingService,
    CommercialPurchasesService,
    PartySubledgersService,
    AccountingViewsService,
    AccountingReportingService,
    FinancialStatementsService,
    XlsxExportService,
    ReportApprovalService,
  ],

  exports: [
    AccountingService,
    AccountingReportingService,
    XlsxExportService,
    ReportApprovalService,
  ],
})
export class AccountingModule {}
