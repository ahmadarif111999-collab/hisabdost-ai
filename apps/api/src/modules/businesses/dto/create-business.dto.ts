import { AccountType, EntityType } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsIn, ArrayMaxSize, IsArray, IsBoolean, IsEnum, IsInt, IsNumber, IsOptional, IsString, Max, Min, MaxLength, Matches, ValidateNested } from 'class-validator';

export class OnboardingAccountDto {
  @IsOptional() @IsBoolean() requiresReview?:boolean;
  @Matches(/^[A-Za-z0-9._-]{1,20}$/) code!: string;
  @IsString() @MaxLength(120) name!: string;
  @IsEnum(AccountType) type!: AccountType;
}

export class OnboardingBalanceDto {
  @IsString() code!: string;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(1000000000000) debit!: number;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(1000000000000) credit!: number;
}

export class CostCentreSelectionDto {
  @IsString() @MaxLength(40) templateId!: string;
  @Matches(/^[a-f0-9]{64}$/) revision!: string;
  @IsArray() @ArrayMaxSize(100) @IsString({each:true}) codes!: string[];
}

class ProfileDto {
  @IsString() @MaxLength(1200) description!: string;
  @IsString() @MaxLength(320) address!: string;
  @IsString() @MaxLength(254) email!: string;
  @IsString() @MaxLength(40) phone!: string;
  @IsString() @MaxLength(100) provincialId!: string;
  @IsString() @MaxLength(120) taxOffice!: string;
  @IsIn(['','Public limited','Single member company','LLP','Nonprofit / trust']) legalForm!: string;
  @IsIn(['PKR','USD','EUR','GBP','AED','SAR','CNY']) tradeCurrency!: string;
  @IsString() @MaxLength(25) fxRate!: string;
  @IsString() @MaxLength(10) fxDate!: string;
  @IsString() @MaxLength(160) fxBasis!: string;
}
class OpeningParty {
  @IsIn(['1100','2000']) code!: string;
  @IsString() @MaxLength(200) name!: string;
  @IsNumber({maxDecimalPlaces:2}) @Min(0.01) @Max(1e12) amount!: number;
}
export class ClientSetupDto {
  @IsOptional() @ValidateNested() @Type(()=>ProfileDto) profile?: ProfileDto;
  @IsOptional() @IsArray() @ArrayMaxSize(100) centres?: {name:string;code:string;parentCode:string|null}[];
  @IsOptional() @IsArray() @ArrayMaxSize(150) @ValidateNested({each:true}) @Type(()=>OpeningParty) parties?: OpeningParty[];
  @IsOptional() @ValidateNested() @Type(() => CostCentreSelectionDto) costCentreSelection?: CostCentreSelectionDto;
  @Matches(/^[a-zA-Z0-9_-]{16,100}$/) operationId!: string;
  @IsInt() @Min(1) @Max(12) fiscalYearStartMonth!: number;
  @IsInt() @Min(1) @Max(31) fiscalYearStartDay!: number;
  @IsInt() @Min(1900) @Max(9999) earliestFiscalYear!: number;
  @IsArray() @ArrayMaxSize(300) @IsString({ each: true }) accountCodes!: string[];
  @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => OnboardingAccountDto) additionalAccounts!: OnboardingAccountDto[];
  @IsArray() @ArrayMaxSize(400) @ValidateNested({ each: true }) @Type(() => OnboardingBalanceDto) openingBalances!: OnboardingBalanceDto[];
  @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) dashboardMetrics!: string[];
  @IsArray() @ArrayMaxSize(100) @IsString({ each: true }) dashboardAccountCodes!: string[];
}

export class CreateBusinessDto {
  @IsOptional() @ValidateNested() @Type(() => ClientSetupDto)
  setup?: ClientSetupDto;

  @IsString()
  name!: string;

  @IsOptional()
  @IsString()
  legalName?: string;

  @IsOptional()
  @IsString()
  businessType?: string;

  @IsOptional()
  @IsEnum(EntityType)
  entityType?: EntityType;

  @IsOptional()
  @IsString()
  city?: string;

  @IsOptional()
  @IsString()
  ntn?: string;

  @IsOptional()
  @IsString()
  strn?: string;

  @IsOptional()
  @IsBoolean()
  isSalesTaxRegistered?: boolean;

  @IsOptional()
  @IsBoolean()
  isWithholdingAgent?: boolean;

  @IsOptional()
  @IsBoolean()
  isSecpRegistered?: boolean;
}
