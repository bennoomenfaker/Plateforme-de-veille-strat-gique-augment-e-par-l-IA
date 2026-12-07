import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { getJwtSecret } from '../auth/jwt-secret';
import { EtlService } from './etl.service';
import { EtlController } from './etl.controller';
import { PrismaService } from '../prisma/prisma.service';

@Module({
  imports: [
    JwtModule.register({
      secret: getJwtSecret(),
      signOptions: { expiresIn: '1d' },
    }),
  ],
  providers: [EtlService, PrismaService],
  controllers: [EtlController],
  exports: [EtlService],
})
export class EtlModule {}
