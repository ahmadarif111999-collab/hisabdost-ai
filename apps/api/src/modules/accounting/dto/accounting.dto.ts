import { AccountType } from '@prisma/client';
import { IsArray, IsEnum, IsIn, IsNumber, IsOptional, IsString, Min, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';

export class CreateSaleDto {
  @IsOptional()
  @IsString()
  operationId?: string;

  @IsNumber()
  @Min(1)
  amount!: number;

  @IsOptional()
  @IsIn(['cash', 'bank', 'wallet', 'credit'])
  paymentMethod?: 'cash' | 'bank' | 'wallet' | 'credit';

  @IsOptional()
  @IsString()
  customerName?: string;

  @IsOptional()
  @IsString()
  accountCode?: string;

  @IsOptional()
  @IsString()
  date?: string;

  @IsOptional()
  @IsString()
  description?: string;
}

export class CreatePurchaseDto {
  @IsOptional()
  @IsString()
  operationId?: string;

  @IsNumber()
  @Min(1)
  amount!: number;

  @IsOptional()
  @IsIn(['cash', 'bank', 'wallet', 'payable'])
  paymentMethod?: 'cash' | 'bank' | 'wallet' | 'payable';

  @IsOptional()
  @IsString()
  vendorName?: string;

  @IsOptional()
  @IsString()
  accountCode?: string;

  @IsOptional()
  @IsString()
  date?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsString()
  documentId?: string;
}

export class CreateExpenseDto {
  @IsOptional()
  @IsString()
  operationId?: string;

  @IsNumber()
  @Min(1)
  amount!: number;

  @IsOptional()
  @IsIn(['cash', 'bank', 'wallet', 'payable'])
  paymentMethod?: 'cash' | 'bank' | 'wallet' | 'payable';

  @IsOptional()
  @IsString()
  category?: string;

  @IsOptional()
  @IsString()
  accountCode?: string;

  @IsOptional()
  @IsString()
  vendorName?: string;

  @IsOptional()
  @IsString()
  date?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsString()
  documentId?: string;
}

export class CreatePaymentDto {
  @IsOptional()
  @IsString()
  operationId?: string;

  @IsNumber()
  @Min(1)
  amount!: number;

  @IsIn(['cash', 'bank', 'wallet'])
  paymentMethod!: 'cash' | 'bank' | 'wallet';

  @IsOptional()
  @IsString()
  partyName?: string;

  @IsOptional()
  @IsString()
  partyId?: string;

  @IsOptional()
  @IsString()
  date?: string;

  @IsOptional()
  @IsString()
  notes?: string;
}

export class StockCountDto {
  @IsOptional() @IsString() operationId?:string;
  @IsString() date!:string;
  @IsNumber() @Min(0) value!:number;
  @IsOptional() @IsNumber() expected?:number;
  @IsOptional() @IsString() note?:string;
}

export class TreasuryVoucherDto {
  @IsOptional() @IsNumber() @Min(0.01) withholdingRate?: number;
  @IsOptional() @IsString() withholdingSection?:string;
  @IsString() operationId!: string;
  @IsIn(['BPV','BRV','CPV','CRV','CV']) voucherType!: 'BPV' | 'BRV' | 'CPV' | 'CRV' | 'CV';
  @IsString() treasuryAccountId!: string;
  @IsString() counterAccountId!: string;
  @IsNumber() @Min(0.01) amount!: number;
  @IsString() date!: string;
  @IsString() narration!: string;
  @IsOptional() @IsString() partyId?: string;
  @IsOptional() @IsString() treasuryCostCentreId?: string;
  @IsOptional() @IsString() counterCostCentreId?: string;
  @IsOptional() @IsString() externalReference?: string;
}

export class CreateAccountDto {
  @IsOptional()
  @IsString()
  parentAccountId?: string;

  @IsString()
  name!: string;

  @IsEnum(AccountType)
  type!: AccountType;

  @IsOptional()
  @IsString()
  code?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  requiresReview?: boolean;
}

export class JournalLineDto {
  @IsOptional()
  @IsIn(['customer', 'vendor'])
  partyType?: 'customer' | 'vendor';

  @IsOptional()
  @IsString()
  partyId?: string;

  @IsOptional()
  @IsString()
  costCentreId?: string;

  @IsString()
  accountId!: string;

  @IsNumber()
  debit!: number;

  @IsNumber()
  credit!: number;

  @IsOptional()
  @IsString()
  description?: string;
}

export class CreateJournalEntryDto {
  @IsOptional()
  @IsString()
  operationId?: string;

  @IsString()
  narration!: string;

  @IsOptional()
  @IsString()
  date?: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => JournalLineDto)
  lines!: JournalLineDto[];
}

export class ReportFilterDto {
  @IsOptional()
  @IsString()
  from?: string;

  @IsOptional()
  @IsString()
  to?: string;

  @IsOptional()
  @IsArray()
  accountCodes?: string[];

  @IsOptional()
  @IsArray()
  accountIds?: string[];

  @IsOptional()
  @IsString()
  customerId?: string;

  @IsOptional()
  @IsString()
  vendorId?: string;

  @IsOptional()
  @IsString()
  paymentStatus?: string;

  @IsOptional()
  @IsString()
  documentStatus?: string;

  @IsOptional()
  @IsString()
  approvalStatus?: string;

  @IsOptional()
  @IsNumber()
  minAmount?: number;

  @IsOptional()
  @IsNumber()
  maxAmount?: number;
}

export class ExportReportDto extends ReportFilterDto {
  @IsString()
  reportType!: string;

  @IsIn(['excel', 'csv', 'pdf', 'word', 'docx', 'json'])
  format!: 'excel' | 'csv' | 'pdf' | 'word' | 'docx' | 'json';
}

export class RequestReportExportDto extends ExportReportDto {
  @IsOptional()
  @IsString()
  reason?: string;
}
