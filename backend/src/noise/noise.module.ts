import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { getJwtSecret } from '../auth/jwt-secret';
import { OrgAccessService } from '../common/org-access.service';
import { PrismaService } from '../prisma/prisma.service';
import { NoiseController } from './noise.controller';
import { NoiseService } from './noise.service';

/**
 * T-6.2 — mesure du taux de bruit.
 * Lecture seule : agrège `RawItem`, `ProcessedItem`, `DocumentQualification`
 * et `CollectionJob.logs` sans jamais écrire.
 */
@Module({
  imports: [
    JwtModule.register({
      secret: getJwtSecret(),
      signOptions: { expiresIn: '1d' },
    }),
  ],
  controllers: [NoiseController],
  providers: [NoiseService, OrgAccessService, PrismaService],
  exports: [NoiseService],
})
export class NoiseModule {}
