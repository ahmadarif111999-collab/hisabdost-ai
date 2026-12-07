import { CostCentresController, CostCentreLibraryController } from './cost-centres.controller';
import { CostCentresService } from './cost-centres.service';
import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PrismaModule } from '../../prisma/prisma.module';
import { PartyMastersController } from './party-masters.controller';
import { PartyMastersService } from './party-masters.service';
import { BusinessesController } from './businesses.controller';
import { BusinessesService } from './businesses.service';

@Module({
  imports: [AuthModule, PrismaModule],
  controllers: [BusinessesController, PartyMastersController, CostCentresController, CostCentreLibraryController],
  providers: [BusinessesService, PartyMastersService, CostCentresService],
  exports: [BusinessesService],
})
export class BusinessesModule {}
