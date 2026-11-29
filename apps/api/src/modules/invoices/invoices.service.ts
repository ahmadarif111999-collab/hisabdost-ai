import {
  BadRequestException,
  Injectable,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { executePosting, newPostingReference, positiveAmount } from '../../common/accounting-posting.util';
import { BusinessesService } from '../businesses/businesses.service';
import { PeriodsService } from '../periods/periods.service';
import { ReferenceNumbersService } from '../reference-numbers/reference-numbers.service';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateInvoiceDto } from './dto/create-invoice.dto';

@Injectable()
export class InvoicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly businesses: BusinessesService,
    private readonly periods: PeriodsService,
    private readonly references: ReferenceNumbersService,
  ) {}

  async list(
    userId: string,
    businessId: string,
  ) {
    await this.businesses.getAccessibleBusiness(
      userId,
      businessId,
    );

    const invoices =
      await this.prisma.invoice.findMany({
        where: {
          businessId,
        },
        include: {
          customer: true,
          items: true,
        },
        orderBy: {
          createdAt: 'desc',
        },
      });

    const referenceMap =
      await this.references.ensureMany(
        businessId,
        'invoice',
        invoices.map((invoice) => ({
          id: invoice.id,
          date: invoice.invoiceDate,
        })),
      );

    return invoices.map((invoice) => {
      const readableNumber =
        referenceMap[invoice.id] ||
        invoice.invoiceNumber;

      return {
        ...invoice,
        legacyInvoiceNumber:
          invoice.invoiceNumber,
        invoiceNumber:
          readableNumber,
        displayNumber:
          readableNumber,
      };
    });
  }

  async create(
    userId: string,
    businessId: string,
    dto: CreateInvoiceDto,
  ) {
    await this.businesses.getAccessibleBusiness(
      userId,
      businessId,
    );

    if (!dto.items?.length) {
      throw new BadRequestException(
        'At least one invoice item is required',
      );
    }

    const invoiceDate =
      dto.invoiceDate
        ? new Date(dto.invoiceDate)
        : new Date();

    if (
      Number.isNaN(
        invoiceDate.getTime(),
      )
    ) {
      throw new BadRequestException(
        'Invalid invoice date',
      );
    }

    for (const item of dto.items) {
      positiveAmount(item.quantity);
      if (typeof item.unitPrice !== 'number' || !Number.isFinite(item.unitPrice) || item.unitPrice < 0) {
        throw new BadRequestException('Invalid invoice item unit price');
      }
    }
    const dueDate = dto.dueDate ? new Date(dto.dueDate) : undefined;
    if (dueDate && Number.isNaN(dueDate.getTime())) throw new BadRequestException('Invalid invoice due date');
    const total = dto.items.reduce((sum, item) => sum.plus(new Prisma.Decimal(item.quantity).mul(item.unitPrice)), new Prisma.Decimal(0));
    if (!total.gt(0)) throw new BadRequestException('Invoice total must be greater than zero');

    return executePosting(this.prisma, businessId, userId, 'invoice', dto,
      () => this.periods.ensurePostingAllowed(userId, businessId, invoiceDate),
      async (tx, period) => {
        const ar = await tx.account.findUnique({ where: { businessId_code: { businessId, code: '1100' } } });
        const sales = await tx.account.findUnique({ where: { businessId_code: { businessId, code: '4000' } } });
        if (!ar || !sales || !ar.isActive || !sales.isActive || ar.type !== 'ASSET' || sales.type !== 'INCOME') {
          throw new BadRequestException('Required active receivable and sales accounts are missing or invalid');
        }
        const customer = dto.customerName ? await this.findOrCreateCustomer(businessId, dto.customerName, tx) : null;
        const invoiceNumber = await this.references.nextReferenceNo(businessId, 'invoice', invoiceDate, tx);
        const invoice = await tx.invoice.create({
          data: {
            businessId, customerId: customer?.id, invoiceNumber, invoiceDate, dueDate,
            subtotal: total, totalAmount: total, notes: dto.notes,
            items: { create: dto.items.map(item => ({
              description: item.description, quantity: item.quantity, unitPrice: item.unitPrice,
              lineTotal: new Prisma.Decimal(item.quantity).mul(item.unitPrice),
            })) },
          },
          include: { customer: true, items: true },
        });
        await newPostingReference(tx, this.references, businessId, 'invoice', invoice.id, invoiceDate, invoiceNumber);
        const entry = await tx.journalEntry.create({
          data: {
            businessId, accountingPeriodId: period.id, entryDate: invoiceDate,
            sourceType: 'invoice', sourceId: invoice.id, narration: `Invoice ${invoiceNumber}`,
            createdById: userId,
            lines: { create: [
              { accountId: ar.id, debit: total, credit: 0, partyType: 'customer', partyId: customer?.id },
              { accountId: sales.id, debit: 0, credit: total },
            ] },
          },
        });
        await newPostingReference(tx, this.references, businessId, 'journal', entry.id, invoiceDate);
        return {
          ...invoice, displayNumber: invoice.invoiceNumber,
          accountingPeriod: { id: period.id, label: period.label, status: period.status },
        };
      },
    );
  }

  private async findOrCreateCustomer(
    businessId: string,
    name: string,
    tx: Prisma.TransactionClient = this.prisma,
  ) {
    const cleanName =
      name.trim();

    if (!cleanName) {
      throw new BadRequestException(
        'Customer name cannot be empty',
      );
    }

    const existing =
      await tx.customer.findFirst({
        where: {
          businessId,
          name: {
            equals: cleanName,
            mode: 'insensitive',
          },
        },
      });

    if (existing) {
      return existing;
    }

    return tx.customer.create({
      data: {
        businessId,
        name: cleanName,
      },
    });
  }
}
