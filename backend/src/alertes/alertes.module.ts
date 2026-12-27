import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { getJwtSecret } from '../auth/jwt-secret';
import { AlertesController } from './alertes.controller';
import { AlertesService } from './alertes.service';
import { PrismaService } from '../prisma/prisma.service';
import { AuthMailModule } from '../auth-mail/auth-mail.module';
import { NotificationsService } from '../notifications/notifications.service';

@Module({
  imports: [
    JwtModule.register({
      secret: getJwtSecret(),
      signOptions: { expiresIn: '1d' },
    }),
    AuthMailModule,
  ],
  controllers: [AlertesController],
  providers: [AlertesService, NotificationsService, PrismaService],
  exports: [AlertesService],
})
export class AlertesModule {}
