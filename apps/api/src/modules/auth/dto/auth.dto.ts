import { IsBoolean, MaxLength, IsEmail, IsOptional, IsString, MinLength } from 'class-validator';

export class RegisterDto {
  @IsString()
  name!: string;

  @IsEmail()
  email!: string;

  @IsOptional()
  @IsString()
  phone?: string;

  @IsString()
  @MinLength(8)
  password!: string;
}

export class RecoveryRequestDto {
  @IsEmail()
  @MaxLength(254)
  email!: string;
}

export class LoginDto extends RecoveryRequestDto {
  @IsOptional()
  @IsBoolean()
  includePartnerHome?: boolean;

  @IsString()
  password!: string;
}

export class RecoverDto extends LoginDto {
  @IsString()
  @MaxLength(1024)
  code!: string;
}
