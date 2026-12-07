import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { getJwtSecret } from '../auth/jwt-secret';
import { PrismaService } from '../prisma/prisma.service';
import { SourceRegistryController } from './source-registry.controller';
import { SourceRegistryService } from './source-registry.service';

@Module({
  imports: [
    JwtModule.register({
      secret: getJwtSecret(),
      signOptions: { expiresIn: '1d' },
    }),
  ],
  controllers: [SourceRegistryController],
  providers: [SourceRegistryService, PrismaService],
  exports: [SourceRegistryService],
})
export class SourceRegistryModule {}
