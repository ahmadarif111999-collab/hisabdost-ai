import { IsString, MaxLength } from 'class-validator';

export class ParseTransactionDto {
  @IsString()
  @MaxLength(1000)
  message!: string;
}
