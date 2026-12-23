import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsOptional, IsString, MaxLength, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { CreateInvoiceItemDto } from '../../invoices/dto/create-invoice.dto';

export class CommercialPurchaseDto {
  @IsString() operationId!: string;
  @IsString() @IsIn(['purchase', 'expense']) kind!: 'purchase' | 'expense';
  @IsString() date!: string;
  @IsOptional() @IsString() dueDate?: string;
  @IsOptional() @IsString() vendorId?: string;
  @IsOptional() @IsString() @MaxLength(200) supplierReference?: string;
  @IsString() @IsIn(['payable', 'paid']) paymentMode!: 'payable' | 'paid';
  @IsString() paymentAccountId!: string;
  @IsString() @IsIn(['recoverable', 'nonrecoverable']) taxTreatment!: 'recoverable' | 'nonrecoverable';
  @IsOptional() @IsString() @MaxLength(1000) notes?: string;
  @IsOptional() @IsString() documentId?: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100)
  @ValidateNested({ each: true }) @Type(() => CreateInvoiceItemDto)
  items!: CreateInvoiceItemDto[];
}
