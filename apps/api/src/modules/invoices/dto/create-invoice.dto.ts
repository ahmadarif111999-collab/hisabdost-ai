import { ArrayMaxSize, ArrayMinSize, IsArray, IsNumber, IsOptional, IsString, MaxLength, Min, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';

export class CreateInvoiceItemDto {
  @IsOptional() @IsString() taxCategory?:string;
  @IsOptional() @IsNumber() @Min(0) taxRate?:number;
  @IsString() @MaxLength(500) description!: string;
  @IsNumber() @Min(0.0001) quantity!: number;
  @IsNumber() @Min(0) unitPrice!: number;
  @IsOptional() @IsNumber() @Min(0) discountAmount?: number;
  @IsOptional() @IsNumber() @Min(0) taxAmount?: number;
  @IsOptional() @IsString() accountId?: string;
  @IsOptional() @IsString() costCentreId?: string;
}

export class CreateInvoiceDto {
  @IsOptional() @IsString() operationId?: string;
  @IsOptional() @IsString() customerName?: string;
  @IsOptional() @IsString() customerId?: string;
  @IsOptional() @IsString() receivableAccountId?: string;
  @IsOptional() @IsString() invoiceDate?: string;
  @IsOptional() @IsString() dueDate?: string;
  @IsOptional() @IsString() @MaxLength(2000) notes?: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100)
  @ValidateNested({ each: true }) @Type(() => CreateInvoiceItemDto)
  items!: CreateInvoiceItemDto[];
}
