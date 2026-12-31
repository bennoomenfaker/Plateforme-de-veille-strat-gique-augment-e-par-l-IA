import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { getJwtSecret } from '../auth/jwt-secret';
import { AnalyseController } from './analyse.controller';
import { AnalyseService } from './analyse.service';
import { PrismaService } from '../prisma/prisma.service';
import { NoiseModule } from '../noise/noise.module';

@Module({
  imports: [
    NoiseModule,
    JwtModule.register({
      secret: getJwtSecret(),
      signOptions: { expiresIn: '1d' },
    }),
  ],
  controllers: [AnalyseController],
  providers: [AnalyseService, PrismaService],
  exports: [AnalyseService],
})
export class AnalyseModule {}
