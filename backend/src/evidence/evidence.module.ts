import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { getJwtSecret } from '../auth/jwt-secret';
import { PrismaService } from '../prisma/prisma.service';
import { SourceRegistryModule } from '../source-registry/source-registry.module';
import { EvidenceController } from './evidence.controller';
import { EvidenceService } from './evidence.service';

@Module({
  imports: [
    JwtModule.register({
      secret: getJwtSecret(),
      signOptions: { expiresIn: '1d' },
    }),
    SourceRegistryModule,
  ],
  controllers: [EvidenceController],
  providers: [EvidenceService, PrismaService],
  exports: [EvidenceService],
})
export class EvidenceModule {}
