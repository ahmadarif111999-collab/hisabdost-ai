import {bookDate} from '../../common/book-date';
import { balanceJournalFilter } from '../../common/accounting-balance.util';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Account, AccountType, AccountingPeriod, Business, PeriodStatus } from '@prisma/client';
import { BusinessesService } from '../businesses/businesses.service';
import { PrismaService } from '../../prisma/prisma.service';
import {
  formatPakistanDate,
  formatPakistanDateTime,
  normalBalanceLabel,
} from '../../common/accounting-format.util';


type FiscalCalendarDto = {
  fiscalYearStartMonth: number;
  fiscalYearStartDay: number;
  reason?: string;
};

type OpeningBalanceRowDto = {
  accountId: string;
  debit?: number;
  credit?: number;
};

type SaveOpeningBalancesDto = {
  rows: OpeningBalanceRowDto[];
  narration?: string;
  reason?: string;
};

type ClosingLine = {
  accountId: string;
  code: string;
  account: string;
  type: AccountType;
  debit: number;
  credit: number;
  description: string;
};

@Injectable()
export class PeriodsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly businesses: BusinessesService,
  ) {}

  private overlappingPairs<T extends { id: string; startDate: Date; endDate: Date }>(periods: T[]) {
    const pairs: Array<{ firstId: string; secondId: string }> = [];
    for (let i = 0; i < periods.length; i++) {
      for (let j = i + 1; j < periods.length; j++) {
        if (periods[i].startDate <= periods[j].endDate && periods[j].startDate <= periods[i].endDate) {
          pairs.push({ firstId: periods[i].id, secondId: periods[j].id });
        }
      }
    }
    return pairs;
  }

  async calendarConflicts(userId: string, businessId: string) {
    const access = await this.businesses.getUserAccessForBusiness(userId, businessId);
    const periods = await this.prisma.accountingPeriod.findMany({ where: { businessId },
      orderBy: { startDate: 'asc' }, include: { _count: { select: { journalEntries: true, openingBalances: true } } } });
    const conflicts = this.overlappingPairs(periods);
    const affected = new Set(conflicts.flatMap(p => [p.firstId, p.secondId]));
    return { businessName: access.business.name, conflicts, canCorrect: !!access.firmMembership,
      periods: periods.filter(p => affected.has(p.id)).map(p => ({
        ...this.serializePeriod(p), journalCount: p._count.journalEntries, openingBalancesCount: p._count.openingBalances,
        // An end-only trim cannot move the opening date. Never propose deletion or a guessed replacement period.
        proposedEnd: (() => {
          const next = periods.find(q => q.id !== p.id && q.startDate > p.startDate && q.startDate <= p.endDate);
          if (!next || p.status !== PeriodStatus.OPEN || p.closedAt || p.reopenedAt || p.finalizedAt) return null;
          const end = new Date(next.startDate.getTime() - 1);
          return periods.some(q => q.id !== p.id && q.startDate <= end && q.endDate >= p.startDate) ? null : end.toISOString();
        })(),
      })) };
  }

  private async assertNoCalendarConflicts(businessId: string) {
    const periods = await this.prisma.accountingPeriod.findMany({ where: { businessId }, select: { id: true, startDate: true, endDate: true } });
    if (this.overlappingPairs(periods).length) throw new BadRequestException('Accounting calendar contains overlapping periods. Open Accounting Periods to review the conflicts before posting or changing balances.');
  }

  async trimConflictingPeriod(userId: string, businessId: string, periodId: string, dto: { expectedEnd: string; proposedEnd: string; reason: string }) {
    const access = await this.businesses.getUserAccessForBusiness(userId, businessId);
    if (!access.firmMembership) throw new ForbiddenException('Only firm users can correct accounting periods.');
    const reason = typeof dto.reason === 'string' ? dto.reason.trim() : '';
    if (!reason || reason.length > 500) throw new BadRequestException('A reason of 1–500 characters is required.');
    return this.prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "Business" WHERE "id" = ${businessId} FOR UPDATE`;
      const periods = await tx.accountingPeriod.findMany({ where: { businessId }, orderBy: { startDate: 'asc' } });
      const period = periods.find(p => p.id === periodId);
      if (!period) throw new NotFoundException('Accounting period not found.');
      await tx.$queryRaw`SELECT "id" FROM "AccountingPeriod" WHERE "id" = ${periodId} FOR UPDATE`;
      const fresh = await tx.accountingPeriod.findUniqueOrThrow({ where: { id: periodId } });
      if (fresh.status !== PeriodStatus.OPEN || fresh.closedAt || fresh.reopenedAt || fresh.finalizedAt || fresh.autoClosedAt) throw new BadRequestException('Only an unclosed, never-reopened open period can be trimmed.');
      if (fresh.endDate.toISOString() !== dto.expectedEnd) throw new BadRequestException('Period changed. Reload and review again.');
      const next = periods.find(q => q.id !== periodId && q.startDate > fresh.startDate && q.startDate <= fresh.endDate);
      if (!next) throw new BadRequestException('No safe end-date trim is available. Manual review is required.');
      const endDate = new Date(next.startDate.getTime() - 1);
      if (endDate.toISOString() !== dto.proposedEnd || endDate < fresh.startDate || periods.some(q => q.id !== periodId && q.startDate <= endDate && q.endDate >= fresh.startDate)) throw new BadRequestException('The suggested correction is stale or still overlaps another period.');
      // Preserve all existing records. Refuse any change that would exclude a linked journal or leave a foreign/unassigned journal in the retained dates.
      const excluded = await tx.journalEntry.count({ where: { accountingPeriodId: periodId, OR: [{ entryDate: { lt: fresh.startDate } }, { entryDate: { gt: endDate } }, { businessId: { not: businessId } }] } });
      const ambiguous = await tx.journalEntry.count({ where: { businessId, entryDate: { gte: fresh.startDate, lte: endDate }, OR: [{ accountingPeriodId: null }, { accountingPeriodId: { not: periodId } }] } });
      const closing = await tx.journalEntry.count({ where: { accountingPeriodId: periodId, OR: [{ isSystemGenerated: true }, { lockedAt: { not: null } }] } });
      const openings = await tx.openingBalance.count({ where: { accountingPeriodId: periodId } });
      if (excluded || ambiguous || closing || openings) throw new BadRequestException('This correction would affect existing journal assignments, system/locked entries or opening balances. No changes made; manual accounting review is required.');
      // The later period may have an opening journal based on the previous date ranges. Do not change its accounting basis automatically.
      const laterOpenings = await tx.openingBalance.count({ where: { accountingPeriodId: next.id } });
      const laterSystem = await tx.journalEntry.count({ where: { accountingPeriodId: next.id, sourceType: 'opening_balance' } });
      if (laterOpenings || laterSystem) throw new BadRequestException('The later period has opening balances. Review the carry-forward before changing dates. No changes made.');
      const updated = await tx.accountingPeriod.update({ where: { id: periodId }, data: { endDate, label: `Transition ${fresh.startDate.toISOString().slice(0, 10)} to ${endDate.toISOString().slice(0, 10)}` } });
      await tx.periodCloseLog.create({ data: { businessId, accountingPeriodId: periodId, performedById: userId, action: 'PERIOD_OVERLAP_END_TRIMMED', reason, beforeJson: this.jsonSafe(fresh), afterJson: this.jsonSafe(updated) } });
      await tx.auditLog.create({ data: { organizationId: access.business.organizationId, businessId, userId, action: 'PERIOD_OVERLAP_END_TRIMMED', entityType: 'AccountingPeriod', entityId: periodId, beforeJson: this.jsonSafe(fresh), afterJson: this.jsonSafe({ period: updated, reason }) } });
      return { message: 'Period end corrected. No journals, opening balances or references were moved or deleted.', period: this.serializePeriod(updated) };
    });
  }

  async dashboard(userId: string, businessId: string) {
    const access = await this.businesses.getUserAccessForBusiness(userId, businessId);
    const ensured = await this.ensureCurrentPeriod(userId, businessId);

    const periods = await this.prisma.accountingPeriod.findMany({
      where: { businessId },
      orderBy: { startDate: 'desc' },
      include: { openingBalances: true },
    });

    const currentPeriod =
      periods.find((period) => period.id === ensured.currentPeriod.id) || ensured.currentPeriod;

    const openingSummary = await this.openingBalanceSummary(businessId, currentPeriod.id);

    return {
      business: {
        id: access.business.id,
        name: access.business.name,
        entityType: access.business.entityType,
        fiscalYearStartMonth: access.business.fiscalYearStartMonth,
        fiscalYearStartDay: access.business.fiscalYearStartDay || 1,
      },
      currentPeriod: this.serializePeriod(currentPeriod),
      periods: periods.map((period) => this.serializePeriod(period)),
      openingSummary,
      autoCloseResult: ensured.autoCloseResult,
      openingRepairResult: ensured.openingRepairResult,
      permissions: {
        canReopenPreviousPeriod: access.firmMembership?.role === 'FIRM_PARTNER',
        canFinalClosePeriod: access.firmMembership?.role === 'FIRM_PARTNER',
        canYearEndClose: access.firmMembership?.role === 'FIRM_PARTNER',
      },
    };
  }

  async updateFiscalCalendar(userId: string, businessId: string, dto: FiscalCalendarDto) {
    const access = await this.businesses.getUserAccessForBusiness(userId, businessId);

    if (!access.firmMembership) {
      throw new ForbiddenException('Only ProBiz firm users can update the fiscal calendar.');
    }

    const fiscalYearStartMonth = Number(dto.fiscalYearStartMonth);
    const fiscalYearStartDay = Number(dto.fiscalYearStartDay);

    if (
      !Number.isInteger(fiscalYearStartMonth) ||
      fiscalYearStartMonth < 1 ||
      fiscalYearStartMonth > 12
    ) {
      throw new BadRequestException('Fiscal year start month must be between 1 and 12.');
    }

    if (
      !Number.isInteger(fiscalYearStartDay) ||
      fiscalYearStartDay < 1 ||
      fiscalYearStartDay > 31
    ) {
      throw new BadRequestException('Fiscal year start day must be between 1 and 31.');
    }

    // Reject impossible recurring dates rather than silently clamping them.
    if (this.safeUtcDate(2025, fiscalYearStartMonth, fiscalYearStartDay).getUTCDate() !== fiscalYearStartDay) {
      throw new BadRequestException('Choose a fiscal start date valid in every year.');
    }
    const now = bookDate();
    const range = this.periodRangeForDate(now, fiscalYearStartMonth, fiscalYearStartDay);
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Business" WHERE "id" = ${businessId} FOR UPDATE`;
      const business = await tx.business.findUniqueOrThrow({ where: { id: businessId } });
      const current = await tx.accountingPeriod.findMany({ where: {
        businessId, startDate: { lte: now }, endDate: { gte: now },
      } });
      if (current.length > 1) throw new BadRequestException('Overlapping current periods exist. Review them before changing the calendar.');
      const period = current[0];
      if (business.fiscalYearStartMonth === fiscalYearStartMonth && (business.fiscalYearStartDay || 1) === fiscalYearStartDay && period) {
        return { message: 'Fiscal calendar unchanged.', business, currentPeriod: this.serializePeriod(period) };
      }
      if (period) {
        await tx.$queryRaw`SELECT "id" FROM "AccountingPeriod" WHERE "id" = ${period.id} FOR UPDATE`;
        const locked = await tx.accountingPeriod.findUniqueOrThrow({ where: { id: period.id } });
        if (locked.status !== PeriodStatus.OPEN) throw new BadRequestException('Only an open current period can be corrected.');
        const excluded = await tx.journalEntry.count({ where: { accountingPeriodId: period.id,
          OR: [{ entryDate: { lt: range.startDate } }, { entryDate: { gt: range.endDate } }] } });
        if (excluded) throw new BadRequestException('The proposed dates exclude existing entries. No changes were made.');
        if (locked.startDate.getTime() !== range.startDate.getTime()) {
          const openings = await tx.openingBalance.count({ where: { accountingPeriodId: period.id } });
          const openingJournals = await tx.journalEntry.count({ where: { accountingPeriodId: period.id, sourceType: 'opening_balance' } });
          if (openings || openingJournals) throw new BadRequestException('Existing opening balances require review before moving the fiscal start date.');
        }
      }
      const overlap = await tx.accountingPeriod.count({ where: { businessId,
        ...(period ? { id: { not: period.id } } : {}), startDate: { lte: range.endDate }, endDate: { gte: range.startDate } } });
      if (overlap) throw new BadRequestException('The proposed dates overlap another accounting period. No changes were made.');
      const unassigned = await tx.journalEntry.count({ where: { businessId, entryDate: { gte: range.startDate, lte: range.endDate },
        OR: [{ accountingPeriodId: null }, ...(period ? [{ accountingPeriodId: { not: period.id } }] : [{ accountingPeriodId: { not: null } }])] } });
      if (unassigned) throw new BadRequestException('Existing entries are assigned to another period or have no period. Review them before changing the calendar.');
      const updatedPeriod = period
        ? await tx.accountingPeriod.update({ where: { id: period.id }, data: range })
        : await tx.accountingPeriod.create({ data: { businessId, ...range, status: PeriodStatus.OPEN } });
      const updated = await tx.business.update({ where: { id: businessId }, data: { fiscalYearStartMonth, fiscalYearStartDay } });
      await tx.auditLog.create({ data: { organizationId: business.organizationId, businessId, userId,
        action: 'CLIENT_FISCAL_CALENDAR_UPDATED', entityType: 'Business', entityId: businessId,
        beforeJson: this.jsonSafe({ fiscalYearStartMonth: business.fiscalYearStartMonth, fiscalYearStartDay: business.fiscalYearStartDay, period }),
        afterJson: this.jsonSafe({ fiscalYearStartMonth, fiscalYearStartDay, period: updatedPeriod, reason: dto.reason || 'Fiscal calendar corrected.' }) } });
      await tx.periodCloseLog.create({ data: { businessId, accountingPeriodId: updatedPeriod.id, performedById: userId,
        action: period ? 'PERIOD_CALENDAR_CORRECTED' : 'PERIOD_CREATED', ...(period ? { beforeJson: this.jsonSafe(period) } : {}), afterJson: this.jsonSafe(updatedPeriod) } });
      return { message: 'Fiscal calendar saved without moving existing entries.', business: updated, currentPeriod: this.serializePeriod(updatedPeriod) };
    });
  }

  async createHistoricalPeriod(userId: string, businessId: string, year: number) {
    const access = await this.businesses.getUserAccessForBusiness(userId, businessId);
    if (!access.firmMembership) throw new ForbiddenException('Only firm users can create historical periods.');
    if (!Number.isInteger(year) || year < 1900 || year > bookDate().getUTCFullYear()) throw new BadRequestException('Invalid fiscal start year.');
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Business" WHERE "id" = ${businessId} FOR UPDATE`;
      const business = await tx.business.findUniqueOrThrow({ where: { id: businessId } });
      const month = business.fiscalYearStartMonth || 7;
      const day = business.fiscalYearStartDay || 1;
      const range = this.periodRangeForDate(this.safeUtcDate(year, month, day), month, day);
      if (range.endDate >= bookDate()) throw new BadRequestException('Select a completed historical fiscal year.');
      const exact = await tx.accountingPeriod.findFirst({ where: { businessId, startDate: range.startDate, endDate: range.endDate } });
      if (exact) return { message: 'Historical period already exists.', period: this.serializePeriod(exact) };
      const overlap = await tx.accountingPeriod.count({ where: { businessId, startDate: { lte: range.endDate }, endDate: { gte: range.startDate } } });
      if (overlap) throw new BadRequestException('Historical year overlaps an existing period.');
      const period = await tx.accountingPeriod.create({ data: { businessId, ...range, status: PeriodStatus.AUTO_CLOSED, autoClosedAt: new Date(), closedAt: new Date() } });
      await tx.periodCloseLog.create({ data: { businessId, accountingPeriodId: period.id, performedById: userId, action: 'HISTORICAL_PERIOD_CREATED', afterJson: this.jsonSafe(period) } });
      return { message: 'Historical year created closed. Authorized reopening is required before posting.', period: this.serializePeriod(period) };
    });
  }

  async ensureCurrentPeriod(userId: string, businessId: string) {
    const access = await this.businesses.getUserAccessForBusiness(userId, businessId);
    await this.assertNoCalendarConflicts(businessId);
    const currentPeriod = await this.getOrCreatePeriodForDate(userId, access.business as Business, bookDate());
    const autoCloseResult = await this.autoClosePreviousPeriods(userId, businessId, currentPeriod.startDate);
    const openingRepairResult = await this.repairOpeningBalances(userId, businessId, currentPeriod.id, true);
    return { message: 'Current period checked.', currentPeriod: this.serializePeriod(currentPeriod), autoCloseResult, openingRepairResult };
  }

  async ensurePostingAllowed(userId: string, businessId: string, entryDateInput?: Date | string) {
    const access = await this.businesses.getUserAccessForBusiness(userId, businessId);
    const business = access.business as Business;

    await this.ensureCurrentPeriod(userId, businessId);

    const entryDate = entryDateInput ? new Date(entryDateInput) : bookDate();

    if (Number.isNaN(entryDate.getTime())) {
      throw new BadRequestException('Invalid accounting entry date.');
    }

    const period = await this.getOrCreatePeriodForDate(userId, business, entryDate);

    if (period.status === PeriodStatus.AUTO_CLOSED) {
      throw new BadRequestException(
        `This entry date falls inside ${period.label}, which is auto-closed. Ask Ahmad Arif to reopen the period before posting.`,
      );
    }

    if (period.status === PeriodStatus.FINAL_CLOSED) {
      throw new BadRequestException(
        `This entry date falls inside ${period.label}, which is final-closed. Posting is blocked.`,
      );
    }

    if (period.status !== PeriodStatus.OPEN && period.status !== PeriodStatus.REOPENED) {
      throw new BadRequestException(`Posting is not allowed in period status: ${period.status}.`);
    }

    return {
      id: period.id,
      label: period.label,
      status: period.status,
      startDate: period.startDate,
      endDate: period.endDate,
    };
  }

  async ensureJournalEntryEditable(userId: string, businessId: string, journalEntryId: string) {
    const entry = await this.prisma.journalEntry.findFirst({
      where: { id: journalEntryId, businessId },
      include: { accountingPeriod: true },
    });

    if (!entry) {
      throw new NotFoundException('Journal entry not found.');
    }

    if (!entry.accountingPeriodId || !entry.accountingPeriod) {
      return this.ensurePostingAllowed(userId, businessId, entry.entryDate);
    }

    const period = entry.accountingPeriod;

    if (period.status === PeriodStatus.AUTO_CLOSED) {
      throw new BadRequestException(
        `This journal entry belongs to ${period.label}, which is auto-closed. Ask Ahmad Arif to reopen the period before editing.`,
      );
    }

    if (period.status === PeriodStatus.FINAL_CLOSED) {
      throw new BadRequestException(
        `This journal entry belongs to ${period.label}, which is final-closed. Editing is blocked.`,
      );
    }

    return {
      id: period.id,
      label: period.label,
      status: period.status,
      startDate: period.startDate,
      endDate: period.endDate,
    };
  }

  async openingBalanceWizard(userId: string, businessId: string, periodId?: string) {
    const access = await this.businesses.getUserAccessForBusiness(userId, businessId);
    const ensured = await this.ensureCurrentPeriod(userId, businessId);

    const periods = await this.prisma.accountingPeriod.findMany({
      where: { businessId },
      include: { openingBalances: true },
      orderBy: { startDate: 'desc' },
    });

    const currentPeriod = await this.prisma.accountingPeriod.findFirst({
      where: { id: ensured.currentPeriod.id, businessId },
      include: { openingBalances: true },
    });

    const selectedPeriod = periodId
      ? await this.prisma.accountingPeriod.findFirst({
          where: { id: periodId, businessId },
          include: { openingBalances: true },
        })
      : currentPeriod;

    if (!selectedPeriod) {
      throw new NotFoundException('Accounting period not found.');
    }

    const accounts = await this.prisma.account.findMany({
      where: { businessId, isActive: true },
      orderBy: { code: 'asc' },
    });

    const balances = await this.prisma.openingBalance.findMany({
      where: { businessId, accountingPeriodId: selectedPeriod.id },
      include: { account: true },
    });

    const balanceMap = new Map(balances.map((row) => [row.accountId, row]));

    const openingEntry = await this.prisma.journalEntry.findFirst({
      where: {
        businessId,
        accountingPeriodId: selectedPeriod.id,
        sourceType: 'opening_balance',
        sourceId: `period:${selectedPeriod.id}`,
      },
      select: {
        id: true,
        entryDate: true,
        narration: true,
        createdAt: true,
        isSystemGenerated: true,
      },
    });

    const totalDebit = balances.reduce((sum, row) => sum + Number(row.debit || 0), 0);
    const totalCredit = balances.reduce((sum, row) => sum + Number(row.credit || 0), 0);

    return {
      business: {
        id: access.business.id,
        name: access.business.name,
        entityType: access.business.entityType,
      },
      currentPeriod: currentPeriod ? this.serializePeriod(currentPeriod) : ensured.currentPeriod,
      selectedPeriod: this.serializePeriod(selectedPeriod),
      periods: periods.map((period) => this.serializePeriod(period)),
      canEdit:
        !!access.firmMembership &&
        (selectedPeriod.status === PeriodStatus.OPEN || selectedPeriod.status === PeriodStatus.REOPENED),
      warning:
        selectedPeriod.status === PeriodStatus.AUTO_CLOSED
          ? 'This period is auto-closed. Ask Ahmad Arif to reopen before editing opening balances.'
          : selectedPeriod.status === PeriodStatus.FINAL_CLOSED
            ? 'This period is final-closed. Opening balances cannot be edited.'
            : null,
      openingEntry,
      totals: {
        debit: totalDebit,
        credit: totalCredit,
        difference: Math.round((totalDebit - totalCredit) * 100) / 100,
        balanced: Math.abs(totalDebit - totalCredit) < 0.01,
      },
      rows: accounts.map((account) => {
        const balance = balanceMap.get(account.id);

        return {
          accountId: account.id,
          code: account.code,
          account: account.name,
          type: account.type,
          debit: Number(balance?.debit || 0),
          credit: Number(balance?.credit || 0),
          requiresReview: account.requiresReview,
          isSystem: account.isSystem,
        };
      }),
    };
  }

  async saveManualOpeningBalances(
    userId: string,
    businessId: string,
    periodId: string,
    dto: SaveOpeningBalancesDto,
  ) {
    const access = await this.businesses.getUserAccessForBusiness(userId, businessId);

    if (!access.firmMembership) {
      throw new ForbiddenException('Only ProBiz firm users can save opening balances.');
    }
    await this.assertNoCalendarConflicts(businessId);

    const period = await this.prisma.accountingPeriod.findFirst({
      where: { id: periodId, businessId },
    });

    if (!period) {
      throw new NotFoundException('Accounting period not found.');
    }

    if (period.status === PeriodStatus.AUTO_CLOSED) {
      throw new BadRequestException(
        `${period.label} is auto-closed. Ask Ahmad Arif to reopen it before editing opening balances.`,
      );
    }

    if (period.status === PeriodStatus.FINAL_CLOSED) {
      throw new BadRequestException(`${period.label} is final-closed. Opening balances cannot be edited.`);
    }

    if (period.status !== PeriodStatus.OPEN && period.status !== PeriodStatus.REOPENED) {
      throw new BadRequestException(`Opening balances cannot be edited in status ${period.status}.`);
    }

    const rows = this.normalizeOpeningRows(dto.rows || []);

    const accountIds = rows.map((row) => row.accountId);
    const accounts = await this.prisma.account.findMany({
      where: {
        businessId,
        id: { in: accountIds },
        isActive: true,
      },
      orderBy: { code: 'asc' },
    });

    const accountMap = new Map(accounts.map((account) => [account.id, account]));

    for (const row of rows) {
      if (!accountMap.has(row.accountId)) {
        throw new BadRequestException('One or more opening-balance accounts do not belong to this client.');
      }
    }

    const totalDebit = rows.reduce((sum, row) => sum + row.debit, 0);
    const totalCredit = rows.reduce((sum, row) => sum + row.credit, 0);
    const difference = Math.round((totalDebit - totalCredit) * 100) / 100;

    if (Math.abs(difference) >= 0.01) {
      throw new BadRequestException(
        `Opening balance is not balanced. Debit ${totalDebit}, Credit ${totalCredit}, Difference ${difference}.`,
      );
    }

    const sourceId = `period:${period.id}`;
    const narration = dto.narration?.trim() || `Opening balances entered manually for ${period.label}.`;

    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "AccountingPeriod" WHERE "id" = ${period.id} FOR UPDATE`;
      const fresh = await tx.accountingPeriod.findUniqueOrThrow({ where: { id: period.id } });
      if (fresh.startDate.getTime() !== period.startDate.getTime() || ![PeriodStatus.OPEN, PeriodStatus.REOPENED].some(status => status === fresh.status)) {
        throw new BadRequestException('Period changed. Reload before saving opening balances.');
      }
      // Party opening breakdowns are tied to the existing journal lines. Do not
      // replace those lines while a party assignment or settlement exists.
      const openingAssignments = await tx.partyOpeningSplit.count({ where: { businessId, line: { journalEntry: { businessId, sourceType: 'opening_balance', sourceId } } } });
      if (openingAssignments) throw new BadRequestException('This opening journal has party opening assignments. Review and remove unused assignments before changing the opening journal. Settlement history is protected.');
      const beforeBalances = await tx.openingBalance.findMany({
        where: { businessId, accountingPeriodId: period.id },
      });

      await tx.openingBalance.deleteMany({
        where: { businessId, accountingPeriodId: period.id },
      });

      if (rows.length) {
        await tx.openingBalance.createMany({
          data: rows.map((row) => ({
            businessId,
            accountingPeriodId: period.id,
            accountId: row.accountId,
            debit: row.debit,
            credit: row.credit,
            narration,
            createdById: userId,
          })),
        });
      }

      const existingEntry = await tx.journalEntry.findFirst({
        where: { businessId, sourceType: 'opening_balance', sourceId },
      });

      if (!rows.length) {
        if (existingEntry) {
          await tx.journalEntry.delete({ where: { id: existingEntry.id } });
        }
      } else if (existingEntry) {
        await tx.journalLine.deleteMany({ where: { journalEntryId: existingEntry.id } });

        await tx.journalEntry.update({
          where: { id: existingEntry.id },
          data: {
            accountingPeriodId: period.id,
            entryDate: period.startDate,
            narration,
            sourceType: 'opening_balance',
            sourceId,
            status: 'POSTED',
            isSystemGenerated: false,
            createdById: userId,
            lines: {
              createMany: {
                data: rows.map((row) => ({
                  accountId: row.accountId,
                  debit: row.debit,
                  credit: row.credit,
                  description: 'Manual opening balance',
                })),
              },
            },
          },
        });
      } else {
        await tx.journalEntry.create({
          data: {
            businessId,
            accountingPeriodId: period.id,
            entryDate: period.startDate,
            sourceType: 'opening_balance',
            sourceId,
            narration,
            status: 'POSTED',
            isSystemGenerated: false,
            createdById: userId,
            lines: {
              createMany: {
                data: rows.map((row) => ({
                  accountId: row.accountId,
                  debit: row.debit,
                  credit: row.credit,
                  description: 'Manual opening balance',
                })),
              },
            },
          },
        });
      }

      await tx.periodCloseLog.create({
        data: {
          businessId,
          accountingPeriodId: period.id,
          action: 'OPENING_BALANCES_MANUAL_POSTED',
          performedById: userId,
          reason: dto.reason || 'Opening balances entered from Opening Balance Wizard.',
          beforeJson: this.jsonSafe(beforeBalances),
          afterJson: this.jsonSafe({ totalDebit, totalCredit, difference, rows }),
        },
      });

      await tx.auditLog.create({
        data: {
          organizationId: access.business.organizationId,
          businessId,
          userId,
          action: 'OPENING_BALANCES_MANUAL_POSTED',
          entityType: 'AccountingPeriod',
          entityId: period.id,
          beforeJson: this.jsonSafe(beforeBalances),
          afterJson: this.jsonSafe({ totalDebit, totalCredit, difference, rows }),
        },
      });
    });

    return {
      message: `Opening balances saved and posted for ${period.label}.`,
      period: this.serializePeriod(period),
      totals: { debit: totalDebit, credit: totalCredit, difference, balanced: true },
    };
  }

  async yearEndClosePeriod(userId: string, businessId: string, periodId: string, reason?: string) {
    await this.assertPartner(userId,businessId);
    await this.businesses.getUserAccessForBusiness(userId, businessId);
    await this.assertNoCalendarConflicts(businessId);

    const business = await this.prisma.business.findFirst({
      where: { id: businessId },
    });

    if (!business) {
      throw new NotFoundException('Client business not found.');
    }

    const period = await this.prisma.accountingPeriod.findFirst({
      where: { id: periodId, businessId },
    });

    if (!period) {
      throw new NotFoundException('Accounting period not found.');
    }

    if (period.status === PeriodStatus.FINAL_CLOSED) {
      throw new BadRequestException(`${period.label} is final-closed. Year-end close cannot be changed.`);
    }

    const closeResult = await this.postYearEndClosingEntry(
      userId,
      business,
      period,
      reason || 'Year-end closing entry posted.',
    );

    const updated = await this.prisma.accountingPeriod.update({
      where: { id: period.id },
      data: {
        status: PeriodStatus.AUTO_CLOSED,
        closedAt: new Date(),
        closedById: userId,
        autoClosedAt: period.autoClosedAt || new Date(),
      },
    });

    await this.prisma.periodCloseLog.create({
      data: {
        businessId,
        accountingPeriodId: period.id,
        action: 'YEAR_END_CLOSE_COMPLETED',
        performedById: userId,
        reason: reason || 'Year-end close from Periods page.',
        beforeJson: this.jsonSafe(period),
        afterJson: this.jsonSafe({
          period: updated,
          closeResult,
        }),
      },
    });

    const nextRepair = await this.repairNextPeriodOpeningBalances(userId, business, updated);

    return {
      message: `${period.label} year-end close completed.`,
      period: this.serializePeriod(updated),
      closeResult,
      nextOpeningRepairResult: nextRepair,
    };
  }

  async repairOpeningBalances(
    userId: string,
    businessId: string,
    periodId: string,
    silent = false,
  ) {
    await this.businesses.getAccessibleBusiness(userId, businessId);
    await this.assertNoCalendarConflicts(businessId);

    const period = await this.prisma.accountingPeriod.findFirst({
      where: { id: periodId, businessId },
    });

    if (!period) {
      throw new NotFoundException('Accounting period not found.');
    }

    const business = await this.prisma.business.findUnique({
      where: { id: businessId },
    });

    if (!business) {
      throw new NotFoundException('Client business not found.');
    }

    if (period.status !== PeriodStatus.OPEN && period.status !== PeriodStatus.REOPENED) {
      if (silent) return { message: 'Opening repair skipped for a closed period.' };
      throw new BadRequestException('Opening repair is not allowed in a closed period.');
    }
    const manual = await this.prisma.journalEntry.findFirst({ where: { businessId, accountingPeriodId: period.id, sourceType: 'opening_balance', isSystemGenerated: false } });
    if (manual) return { message: 'Manual opening balances preserved.' };

    const calculation = await this.calculateOpeningRows(business, period.startDate);

    if (!calculation.isBalanced && !silent) {
      throw new BadRequestException(
        `Opening balance is not balanced. Difference: ${calculation.difference}. Review previous-period postings first.`,
      );
    }

    if (!calculation.isBalanced) {
      return {
        message: 'Opening balance calculation is not balanced, so no system opening journal was posted.',
        ...calculation,
      };
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "AccountingPeriod" WHERE "id" = ${period.id} FOR UPDATE`;
      const fresh = await tx.accountingPeriod.findUniqueOrThrow({ where: { id: period.id } });
      if (fresh.startDate.getTime() !== period.startDate.getTime() || ![PeriodStatus.OPEN, PeriodStatus.REOPENED].some(status => status === fresh.status)) {
        throw new BadRequestException('Period changed during opening balance calculation. Review and retry.');
      }
      const manualNow = await tx.journalEntry.findFirst({ where: { businessId, accountingPeriodId: period.id, sourceType: 'opening_balance', isSystemGenerated: false } });
      if (manualNow) throw new BadRequestException('Manual opening balances are present; automatic repair will not replace them.');
      const sourceId = `period:${period.id}`;
      const existingEntry = await tx.journalEntry.findFirst({
        where: { businessId, sourceType: 'opening_balance', sourceId }, include: { lines: true },
      });
      const existingRows = await tx.openingBalance.findMany({ where: { businessId, accountingPeriodId: period.id } });
      const matches = (rows: Array<{ accountId: string; debit: { toString(): string }; credit: { toString(): string } }>) =>
        rows.length === calculation.rows.length && calculation.rows.every(expected => rows.some(row =>
          row.accountId === expected.accountId && Number(row.debit.toString()) === expected.debit && Number(row.credit.toString()) === expected.credit));
      if ((!existingEntry && !calculation.rows.length && !existingRows.length) ||
          (existingEntry?.isSystemGenerated && existingEntry.status === 'POSTED' && existingEntry.accountingPeriodId === period.id &&
           existingEntry.entryDate.getTime() === period.startDate.getTime() && matches(existingEntry.lines) && matches(existingRows))) return;
      if (existingEntry?.lockedAt || (existingEntry && !existingEntry.isSystemGenerated)) {
        throw new BadRequestException('Protected opening journal differs from calculated balances. Manual review is required.');
      }
      await tx.openingBalance.deleteMany({
        where: { businessId, accountingPeriodId: period.id },
      });

      if (calculation.rows.length) {
        await tx.openingBalance.createMany({
          data: calculation.rows.map((row) => ({
            businessId,
            accountingPeriodId: period.id,
            accountId: row.accountId,
            debit: row.debit,
            credit: row.credit,
            narration: `Opening balance for ${period.label}`,
            createdById: userId,
          })),
        });
      }

      if (!calculation.rows.length) {
        if (existingEntry) {
          await tx.journalEntry.delete({ where: { id: existingEntry.id } });
        }
      } else if (existingEntry) {
        await tx.journalLine.deleteMany({
          where: { journalEntryId: existingEntry.id },
        });

        await tx.journalEntry.update({
          where: { id: existingEntry.id },
          data: {
            accountingPeriodId: period.id,
            entryDate: period.startDate,
            narration: `Opening balances carried forward for ${period.label}.`,
            status: 'POSTED',
            isSystemGenerated: true,
            createdById: userId,
            lines: {
              createMany: {
                data: calculation.rows.map((row) => ({
                  accountId: row.accountId,
                  debit: row.debit,
                  credit: row.credit,
                  description: `Opening balance ${row.side}`,
                })),
              },
            },
          },
        });
      } else {
        await tx.journalEntry.create({
          data: {
            businessId,
            accountingPeriodId: period.id,
            entryDate: period.startDate,
            sourceType: 'opening_balance',
            sourceId,
            narration: `Opening balances carried forward for ${period.label}.`,
            status: 'POSTED',
            isSystemGenerated: true,
            createdById: userId,
            lines: {
              createMany: {
                data: calculation.rows.map((row) => ({
                  accountId: row.accountId,
                  debit: row.debit,
                  credit: row.credit,
                  description: `Opening balance ${row.side}`,
                })),
              },
            },
          },
        });
      }

      await tx.periodCloseLog.create({
        data: {
          businessId,
          accountingPeriodId: period.id,
          action: 'OPENING_BALANCES_REPAIRED',
          performedById: userId,
          afterJson: calculation,
        },
      });
    });

    return {
      message: 'Opening balances repaired.',
      ...calculation,
    };
  }

  async reopenPeriod(userId: string, businessId: string, periodId: string, reason?: string) {
    await this.assertPartner(userId,businessId);
    await this.businesses.getUserAccessForBusiness(userId, businessId);
    await this.assertNoCalendarConflicts(businessId);

    if (!reason || !reason.trim()) {
      throw new BadRequestException('Reason is required to reopen a previous period.');
    }

    const period = await this.prisma.accountingPeriod.findFirst({
      where: { id: periodId, businessId },
    });

    if (!period) {
      throw new NotFoundException('Accounting period not found.');
    }

    if (period.status === PeriodStatus.FINAL_CLOSED) throw new BadRequestException('Final-closed periods cannot be reopened.');

    if (period.status === PeriodStatus.OPEN || period.status === PeriodStatus.REOPENED) {
      throw new BadRequestException('This period is already open/reopened.');
    }

    const updated = await this.prisma.accountingPeriod.update({
      where: { id: periodId },
      data: {
        status: PeriodStatus.REOPENED,
        reopenedAt: new Date(),
        reopenedById: userId,
        reopenReason: reason.trim(),
      },
    });

    await this.prisma.periodCloseLog.create({
      data: {
        businessId,
        accountingPeriodId: periodId,
        action: 'PERIOD_REOPENED_BY_AHMAD',
        performedById: userId,
        reason: reason.trim(),
        beforeJson: this.jsonSafe(period),
        afterJson: this.jsonSafe(updated),
      },
    });

    return {
      message:
        'Period reopened by Ahmad Arif. Changes to this period may affect current-period opening balances.',
      period: this.serializePeriod(updated),
    };
  }

  async finalClosePeriod(userId: string, businessId: string, periodId: string, reason?: string) {
    await this.assertPartner(userId,businessId);
    await this.businesses.getUserAccessForBusiness(userId, businessId);
    await this.assertNoCalendarConflicts(businessId);

    const business = await this.prisma.business.findFirst({
      where: { id: businessId },
    });

    if (!business) {
      throw new NotFoundException('Client business not found.');
    }

    const period = await this.prisma.accountingPeriod.findFirst({
      where: { id: periodId, businessId },
    });

    if (!period) {
      throw new NotFoundException('Accounting period not found.');
    }

    if (period.status === PeriodStatus.FINAL_CLOSED) {
      throw new BadRequestException(`${period.label} is already final-closed.`);
    }

    const closeResult = await this.postYearEndClosingEntry(
      userId,
      business,
      period,
      reason || 'Final year-end closing entry posted.',
    );

    const updated = await this.prisma.accountingPeriod.update({
      where: { id: periodId },
      data: {
        status: PeriodStatus.FINAL_CLOSED,
        finalizedAt: new Date(),
        finalizedById: userId,
        closedAt: new Date(),
        closedById: userId,
      },
    });

    await this.prisma.periodCloseLog.create({
      data: {
        businessId,
        accountingPeriodId: periodId,
        action: 'PERIOD_FINAL_CLOSED_BY_AHMAD',
        performedById: userId,
        reason: reason || 'Final close from Periods page.',
        beforeJson: this.jsonSafe(period),
        afterJson: this.jsonSafe({
          period: updated,
          closeResult,
        }),
      },
    });

    const nextOpeningRepairResult = await this.repairNextPeriodOpeningBalances(userId, business, updated);

    return {
      message: 'Period final-closed by Ahmad Arif.',
      period: this.serializePeriod(updated),
      closeResult,
      nextOpeningRepairResult,
    };
  }

  private async postYearEndClosingEntry(
    userId: string,
    business: Business,
    period: AccountingPeriod,
    reason: string,
  ) {
    const calculation = await this.calculateYearEndClosingRows(business, period);

    if (!calculation.equityAccount && Math.abs(calculation.netProfit) >= 0.01) {
      throw new BadRequestException(
        business.entityType === 'PVT_LTD'
          ? 'Retained Earnings account is missing. Create an equity account named Retained Earnings or code 3200.'
          : 'Owner Capital account is missing. Create an equity account named Owner Capital or code 3000.',
      );
    }

    if (!calculation.isBalanced) {
      throw new BadRequestException(
        `Year-end closing entry is not balanced. Difference: ${calculation.difference}.`,
      );
    }

    const sourceId = `period:${period.id}`;
    const narration = `Year-end close for ${period.label}. ${reason}`;

    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "AccountingPeriod" WHERE "id" = ${period.id} FOR UPDATE`;
      const fresh = await tx.accountingPeriod.findUniqueOrThrow({ where: { id: period.id } });
      if (fresh.businessId !== business.id || fresh.startDate.getTime() !== period.startDate.getTime() || fresh.endDate.getTime() !== period.endDate.getTime() || fresh.status === PeriodStatus.FINAL_CLOSED) {
        throw new BadRequestException('Period changed during year-end closing. Review and retry.');
      }
      const existingEntry = await tx.journalEntry.findFirst({
        where: {
          businessId: business.id,
          sourceType: 'year_end_close',
          sourceId,
        },
      });

      if (!calculation.rows.length) {
        if (existingEntry) {
          await tx.journalEntry.delete({
            where: { id: existingEntry.id },
          });
        }
      } else if (existingEntry) {
        await tx.journalLine.deleteMany({
          where: { journalEntryId: existingEntry.id },
        });

        await tx.journalEntry.update({
          where: { id: existingEntry.id },
          data: {
            accountingPeriodId: period.id,
            entryDate: period.endDate,
            narration,
            status: 'POSTED',
            isSystemGenerated: true,
            createdById: userId,
            lines: {
              createMany: {
                data: calculation.rows.map((row) => ({
                  accountId: row.accountId,
                  debit: row.debit,
                  credit: row.credit,
                  description: row.description,
                })),
              },
            },
          },
        });
      } else {
        await tx.journalEntry.create({
          data: {
            businessId: business.id,
            accountingPeriodId: period.id,
            entryDate: period.endDate,
            sourceType: 'year_end_close',
            sourceId,
            narration,
            status: 'POSTED',
            isSystemGenerated: true,
            createdById: userId,
            lines: {
              createMany: {
                data: calculation.rows.map((row) => ({
                  accountId: row.accountId,
                  debit: row.debit,
                  credit: row.credit,
                  description: row.description,
                })),
              },
            },
          },
        });
      }

      await tx.periodCloseLog.create({
        data: {
          businessId: business.id,
          accountingPeriodId: period.id,
          action: 'YEAR_END_CLOSING_ENTRY_POSTED',
          performedById: userId,
          reason,
          afterJson: this.jsonSafe(calculation),
        },
      });

      await tx.auditLog.create({
        data: {
          organizationId: business.organizationId,
          businessId: business.id,
          userId,
          action: 'YEAR_END_CLOSING_ENTRY_POSTED',
          entityType: 'AccountingPeriod',
          entityId: period.id,
          afterJson: this.jsonSafe(calculation),
        },
      });
    });

    return calculation;
  }

  private async calculateYearEndClosingRows(business: Business, period: AccountingPeriod) {
    const accounts = await this.prisma.account.findMany({
      where: {
        businessId: business.id,
        isActive: true,
      },
      orderBy: { code: 'asc' },
    });

    const lines = await this.prisma.journalLine.findMany({
      where: {
        account: {
          businessId: business.id,
          type: {
            in: [AccountType.INCOME, AccountType.EXPENSE],
          },
        },
        journalEntry: {
          businessId: business.id,
          ...balanceJournalFilter,
          entryDate: {
            gte: period.startDate,
            lte: period.endDate,
          },
          sourceType: {
            not: 'year_end_close',
          },
        },
      },
      include: {
        account: true,
        journalEntry: true,
      },
    });

    const balances = new Map<string, number>();

    for (const line of lines) {
      const signed = this.signedAmount(
        line.account.type,
        Number(line.debit || 0),
        Number(line.credit || 0),
      );

      balances.set(line.accountId, (balances.get(line.accountId) || 0) + signed);
    }

    const rows: ClosingLine[] = [];
    let totalIncome = 0;
    let totalExpense = 0;

    for (const [accountId, signedBalance] of balances.entries()) {
      if (Math.abs(signedBalance) < 0.01) continue;

      const account = accounts.find((item) => item.id === accountId);

      if (!account) continue;

      if (account.type === AccountType.INCOME) {
        totalIncome += signedBalance;

        if (signedBalance > 0) {
          rows.push({
            accountId: account.id,
            code: account.code,
            account: account.name,
            type: account.type,
            debit: signedBalance,
            credit: 0,
            description: `Close income account ${account.code} - ${account.name}`,
          });
        } else {
          rows.push({
            accountId: account.id,
            code: account.code,
            account: account.name,
            type: account.type,
            debit: 0,
            credit: Math.abs(signedBalance),
            description: `Close contra income account ${account.code} - ${account.name}`,
          });
        }
      }

      if (account.type === AccountType.EXPENSE) {
        totalExpense += signedBalance;

        if (signedBalance > 0) {
          rows.push({
            accountId: account.id,
            code: account.code,
            account: account.name,
            type: account.type,
            debit: 0,
            credit: signedBalance,
            description: `Close expense account ${account.code} - ${account.name}`,
          });
        } else {
          rows.push({
            accountId: account.id,
            code: account.code,
            account: account.name,
            type: account.type,
            debit: Math.abs(signedBalance),
            credit: 0,
            description: `Close contra expense account ${account.code} - ${account.name}`,
          });
        }
      }
    }

    const netProfit = totalIncome - totalExpense;
    const equityAccount = this.findProfitCloseAccount(business, accounts);

    if (Math.abs(netProfit) >= 0.01 && equityAccount) {
      if (netProfit > 0) {
        rows.push({
          accountId: equityAccount.id,
          code: equityAccount.code,
          account: equityAccount.name,
          type: equityAccount.type,
          debit: 0,
          credit: netProfit,
          description:
            business.entityType === 'PVT_LTD'
              ? `Transfer profit to retained earnings for ${period.label}`
              : `Transfer profit to owner capital for ${period.label}`,
        });
      } else {
        rows.push({
          accountId: equityAccount.id,
          code: equityAccount.code,
          account: equityAccount.name,
          type: equityAccount.type,
          debit: Math.abs(netProfit),
          credit: 0,
          description:
            business.entityType === 'PVT_LTD'
              ? `Transfer loss to retained earnings for ${period.label}`
              : `Transfer loss to owner capital for ${period.label}`,
        });
      }
    }

    const totalDebit = rows.reduce((sum, row) => sum + row.debit, 0);
    const totalCredit = rows.reduce((sum, row) => sum + row.credit, 0);
    const difference = Math.round((totalDebit - totalCredit) * 100) / 100;

    return {
      period: {
        id: period.id,
        label: period.label,
        startDate: formatPakistanDate(period.startDate),
        endDate: this.displayPeriodEnd(period.endDate),
      },
      totalIncome,
      totalExpense,
      netProfit,
      closeToAccount: equityAccount
        ? {
            id: equityAccount.id,
            code: equityAccount.code,
            name: equityAccount.name,
            type: equityAccount.type,
          }
        : null,
      equityAccount: equityAccount
        ? {
            id: equityAccount.id,
            code: equityAccount.code,
            name: equityAccount.name,
            type: equityAccount.type,
          }
        : null,
      rows,
      totalDebit,
      totalCredit,
      difference,
      isBalanced: Math.abs(difference) < 0.01,
    };
  }

  private findProfitCloseAccount(business: Business, accounts: Account[]) {
    const equityAccounts = accounts.filter((account) => account.type === AccountType.EQUITY);

    if (business.entityType === 'PVT_LTD') {
      return (
        equityAccounts.find((account) => account.code === '3200') ||
        equityAccounts.find((account) => /retained earnings/i.test(account.name)) ||
        equityAccounts.find((account) => /accumulated profit|unappropriated profit/i.test(account.name)) ||
        equityAccounts[0] ||
        null
      );
    }

    return (
      equityAccounts.find((account) => account.code === '3000') ||
      equityAccounts.find((account) => /owner capital/i.test(account.name)) ||
      equityAccounts.find((account) => /capital/i.test(account.name)) ||
      equityAccounts[0] ||
      null
    );
  }

  private async repairNextPeriodOpeningBalances(
    userId: string,
    business: Business,
    closedPeriod: AccountingPeriod,
  ) {
    const nextDate = new Date(closedPeriod.endDate.getTime() + 1);

    if (nextDate > bookDate()) {
      return {
        message: 'Next period is in the future, so opening balances were not created yet.',
      };
    }

    const nextPeriod = await this.getOrCreatePeriodForDate(userId, business, nextDate);

    return this.repairOpeningBalances(userId, business.id, nextPeriod.id, true);
  }

  private normalizeOpeningRows(rows: OpeningBalanceRowDto[]) {
    const cleaned = rows
      .map((row) => ({
        accountId: String(row.accountId || '').trim(),
        debit: Number(row.debit || 0),
        credit: Number(row.credit || 0),
      }))
      .filter((row) => row.accountId && (Math.abs(row.debit) > 0.001 || Math.abs(row.credit) > 0.001));

    for (const row of cleaned) {
      if (row.debit < 0 || row.credit < 0) {
        throw new BadRequestException('Opening balance debit/credit cannot be negative.');
      }

      if (row.debit > 0 && row.credit > 0) {
        throw new BadRequestException('Use either debit or credit on one account line, not both.');
      }
    }

    return cleaned;
  }

  private async getOrCreatePeriodForDate(userId: string, business: Business, entryDate: Date) {
    return this.prisma.$transaction(async (tx) => {
      // Serialize period creation/calendar changes for this business; refresh configuration under lock.
      await tx.$queryRaw`SELECT "id" FROM "Business" WHERE "id" = ${business.id} FOR UPDATE`;
      const fresh = await tx.business.findUniqueOrThrow({ where: { id: business.id } });
      const containing = await tx.accountingPeriod.findMany({ where: { businessId: business.id,
        startDate: { lte: entryDate }, endDate: { gte: entryDate } } });
      if (containing.length > 1) throw new BadRequestException('Entry date matches overlapping periods. Review the accounting calendar.');
      if (containing.length === 1) return containing[0];
      const todayRange = this.periodRangeForDate(bookDate(), fresh.fiscalYearStartMonth || 7, fresh.fiscalYearStartDay || 1);
      const entryRange = this.periodRangeForDate(entryDate, fresh.fiscalYearStartMonth || 7, fresh.fiscalYearStartDay || 1);
      const overlap = await tx.accountingPeriod.count({ where: { businessId: business.id,
        startDate: { lte: entryRange.endDate }, endDate: { gte: entryRange.startDate } } });
      if (overlap) throw new BadRequestException('The requested fiscal year overlaps an existing period.');
      const past = entryRange.endDate < todayRange.startDate;
      const period = await tx.accountingPeriod.create({ data: { businessId: business.id, ...entryRange,
        status: past ? PeriodStatus.AUTO_CLOSED : PeriodStatus.OPEN, autoClosedAt: past ? new Date() : null, closedAt: past ? new Date() : null } });
      await tx.periodCloseLog.create({ data: { businessId: business.id, accountingPeriodId: period.id, performedById: userId,
        action: past ? 'PAST_PERIOD_CREATED_AS_AUTO_CLOSED' : 'PERIOD_CREATED_FOR_ENTRY_DATE', afterJson: this.jsonSafe(period) } });
      return period;
    });
  }

  private async autoClosePreviousPeriods(
    userId: string,
    businessId: string,
    currentPeriodStartDate: Date,
  ) {
    const business = await this.prisma.business.findUnique({
      where: { id: businessId },
    });

    if (!business) {
      return { closedCount: 0, closed: [], failed: [] };
    }

    const previousPeriods = await this.prisma.accountingPeriod.findMany({
      where: {
        businessId,
        endDate: {
          lt: currentPeriodStartDate,
        },
        status: {
          in: [PeriodStatus.OPEN],
        },
      },
    });

    const closed = [];
    const failed = [];

    for (const period of previousPeriods) {
      try {
        const closeResult = await this.postYearEndClosingEntry(
          userId,
          business,
          period,
          'Automatic year-end close before new period.',
        );

        const updated = await this.prisma.accountingPeriod.update({
          where: { id: period.id },
          data: {
            status: PeriodStatus.AUTO_CLOSED,
            autoClosedAt: new Date(),
            closedAt: new Date(),
          },
        });

        await this.prisma.periodCloseLog.create({
          data: {
            businessId,
            accountingPeriodId: period.id,
            action: 'PERIOD_AUTO_CLOSED_ON_NEW_PERIOD',
            performedById: userId,
            beforeJson: this.jsonSafe(period),
            afterJson: this.jsonSafe({
              period: updated,
              closeResult,
            }),
          },
        });

        closed.push(this.serializePeriod(updated));
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Auto-close failed.';

        await this.prisma.periodCloseLog.create({
          data: {
            businessId,
            accountingPeriodId: period.id,
            action: 'PERIOD_AUTO_CLOSE_FAILED',
            performedById: userId,
            reason: message,
            beforeJson: this.jsonSafe(period),
          },
        });

        failed.push({
          period: this.serializePeriod(period),
          message,
        });
      }
    }

    return {
      closedCount: closed.length,
      closed,
      failed,
    };
  }

  private async calculateOpeningRows(business: Business, startDate: Date) {
    const accounts = await this.prisma.account.findMany({
      where: {
        businessId: business.id,
        isActive: true,
      },
      orderBy: { code: 'asc' },
    });

    const lines = await this.prisma.journalLine.findMany({
      where: {
        account: {
          businessId: business.id,
        },
        journalEntry: {
          ...balanceJournalFilter,
          entryDate: {
            lt: startDate,
          },
        },
      },
      include: {
        account: true,
        journalEntry: true,
      },
    });

    const accountMap = new Map(accounts.map((account) => [account.id, account]));
    const permanentBalances = new Map<string, number>();
    let incomeBalance = 0;
    let expenseBalance = 0;

    for (const line of lines) {
      const account = line.account;
      const signed = this.signedAmount(
        account.type,
        Number(line.debit || 0),
        Number(line.credit || 0),
      );

      if (account.type === 'ASSET' || account.type === 'LIABILITY' || account.type === 'EQUITY') {
        permanentBalances.set(account.id, (permanentBalances.get(account.id) || 0) + signed);
      }

      if (account.type === 'INCOME') {
        incomeBalance += signed;
      }

      if (account.type === 'EXPENSE') {
        expenseBalance += signed;
      }
    }

    const netProfit = incomeBalance - expenseBalance;

    if (Math.abs(netProfit) >= 0.01) {
      const equityAccount = this.findProfitCloseAccount(business, accounts);

      if (equityAccount) {
        permanentBalances.set(
          equityAccount.id,
          (permanentBalances.get(equityAccount.id) || 0) + netProfit,
        );
      }
    }

    const rows = Array.from(permanentBalances.entries())
      .map(([accountId, signedBalance]) => {
        const account = accountMap.get(accountId);

        if (!account || Math.abs(signedBalance) < 0.01) return null;

        const dc = this.debitCredit(account.type, signedBalance);

        return {
          accountId,
          code: account.code,
          account: account.name,
          type: account.type,
          signedBalance,
          side: normalBalanceLabel(account.type, signedBalance),
          debit: dc.debit,
          credit: dc.credit,
        };
      })
      .filter(Boolean) as Array<{
      accountId: string;
      code: string;
      account: string;
      type: AccountType;
      signedBalance: number;
      side: string;
      debit: number;
      credit: number;
    }>;

    const totalDebit = rows.reduce((sum, row) => sum + row.debit, 0);
    const totalCredit = rows.reduce((sum, row) => sum + row.credit, 0);
    const difference = Math.round((totalDebit - totalCredit) * 100) / 100;

    return {
      startDate: formatPakistanDate(startDate),
      rows,
      incomeBalance,
      expenseBalance,
      netProfitClosedToEquity: netProfit,
      totalDebit,
      totalCredit,
      difference,
      isBalanced: Math.abs(difference) < 0.01,
    };
  }

  private async openingBalanceSummary(businessId: string, periodId: string) {
    const rows = await this.prisma.openingBalance.findMany({
      where: {
        businessId,
        accountingPeriodId: periodId,
      },
      include: { account: true },
      orderBy: { account: { code: 'asc' } },
    });

    const totalDebit = rows.reduce((sum, row) => sum + Number(row.debit || 0), 0);
    const totalCredit = rows.reduce((sum, row) => sum + Number(row.credit || 0), 0);

    return {
      count: rows.length,
      totalDebit,
      totalCredit,
      difference: Math.round((totalDebit - totalCredit) * 100) / 100,
      rows: rows.map((row) => ({
        id: row.id,
        code: row.account.code,
        account: row.account.name,
        type: row.account.type,
        debit: Number(row.debit || 0),
        credit: Number(row.credit || 0),
      })),
    };
  }

  private signedAmount(type: AccountType, debit: number, credit: number) {
    if (type === AccountType.ASSET || type === AccountType.EXPENSE) {
      return debit - credit;
    }

    return credit - debit;
  }

  private debitCredit(type: AccountType, signedBalance: number) {
    if (Math.abs(signedBalance) < 0.01) {
      return { debit: 0, credit: 0 };
    }

    const normalDebit = type === AccountType.ASSET || type === AccountType.EXPENSE;

    if (normalDebit) {
      return signedBalance >= 0
        ? { debit: signedBalance, credit: 0 }
        : { debit: 0, credit: Math.abs(signedBalance) };
    }

    return signedBalance >= 0
      ? { debit: 0, credit: signedBalance }
      : { debit: Math.abs(signedBalance), credit: 0 };
  }

  private periodRangeForDate(date: Date, fiscalYearStartMonth: number, fiscalYearStartDay: number) {
    const current = this.startOfUtcDate(date);

    let start = this.safeUtcDate(
      current.getUTCFullYear(),
      fiscalYearStartMonth,
      fiscalYearStartDay,
    );

    if (current < start) {
      start = this.safeUtcDate(
        current.getUTCFullYear() - 1,
        fiscalYearStartMonth,
        fiscalYearStartDay,
      );
    }

    const nextStart = this.safeUtcDate(
      start.getUTCFullYear() + 1,
      fiscalYearStartMonth,
      fiscalYearStartDay,
    );

    const endDate = new Date(nextStart.getTime() - 1);

    return {
      startDate: start,
      endDate,
      label: `FY ${start.getUTCFullYear()}-${nextStart.getUTCFullYear()}`,
    };
  }

  private safeUtcDate(year: number, month: number, day: number) {
    const lastDayOfMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const safeDay = Math.min(day, lastDayOfMonth);

    return new Date(Date.UTC(year, month - 1, safeDay, 0, 0, 0, 0));
  }

  private startOfUtcDate(date: Date) {
    return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  }

  private displayPeriodEnd(value: Date | string) {
    // Periods end at 23:59:59.999 UTC. Format the inclusive book date,
    // keeping the original instant for posting checks and date comparisons.
    return formatPakistanDate(this.startOfUtcDate(new Date(value)));
  }

  private serializePeriod(period: any) {
    return {
      id: period.id,
      label: period.label,
      startDate: period.startDate,
      endDate: period.endDate,
      startDateDisplay: formatPakistanDate(period.startDate),
      endDateDisplay: this.displayPeriodEnd(period.endDate),
      status: period.status,
      autoClosedAtDisplay: period.autoClosedAt ? formatPakistanDateTime(period.autoClosedAt) : null,
      closedAtDisplay: period.closedAt ? formatPakistanDateTime(period.closedAt) : null,
      reopenedAtDisplay: period.reopenedAt ? formatPakistanDateTime(period.reopenedAt) : null,
      reopenReason: period.reopenReason || null,
      finalizedAtDisplay: period.finalizedAt ? formatPakistanDateTime(period.finalizedAt) : null,
      openingBalancesCount: period.openingBalances?.length || 0,
    };
  }

  private async canClose(userId: string, businessId:string) {
    const member = await this.businesses.getFirmMembershipForBusiness(userId,businessId);
    return member?.role === 'FIRM_PARTNER';
  }

  private async assertPartner(userId:string,businessId:string) {
    if (!await this.canClose(userId,businessId)) throw new ForbiddenException('An active firm partner is required to reopen or close a period.');
  }

  private jsonSafe(value: any) {
    return JSON.parse(JSON.stringify(value));
  }
}
