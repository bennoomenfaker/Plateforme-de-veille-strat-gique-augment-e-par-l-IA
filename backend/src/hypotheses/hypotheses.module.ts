import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { getJwtSecret } from '../auth/jwt-secret';
import { HypothesesController } from './hypotheses.controller';
import { HypothesesService } from './hypotheses.service';
import { PrismaService } from '../prisma/prisma.service';

@Module({
  imports: [
    JwtModule.register({
      secret: getJwtSecret(),
      signOptions: { expiresIn: '1d' },
    }),
  ],
  controllers: [HypothesesController],
  providers: [HypothesesService, PrismaService],
  exports: [HypothesesService],
})
export class HypothesesModule {}
