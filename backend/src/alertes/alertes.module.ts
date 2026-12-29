import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { getJwtSecret } from '../auth/jwt-secret';
import { AlertesController } from './alertes.controller';
import { AlertesService } from './alertes.service';
import { DiffusionExplanationService } from './diffusion-explanation.service';
import { PrismaService } from '../prisma/prisma.service';
import { AuthMailModule } from '../auth-mail/auth-mail.module';
import { NotificationsService } from '../notifications/notifications.service';
import { EmailDispatchService } from '../notifications/email-dispatch.service';
import { DigestService } from '../notifications/digest.service';
import { MailService } from '../auth-mail/mail.service';

@Module({
  imports: [
    JwtModule.register({
      secret: getJwtSecret(),
      signOptions: { expiresIn: '1d' },
    }),
    AuthMailModule,
  ],
  controllers: [AlertesController],
  providers: [
    AlertesService,
    DiffusionExplanationService,
    NotificationsService,
    MailService,
    {
      provide: EmailDispatchService,
      useFactory: (prisma: PrismaService, notifications: NotificationsService, mail: MailService) =>
        new EmailDispatchService(prisma, notifications, (m) => mail.sendStrategicAlert(m)),
      inject: [PrismaService, NotificationsService, MailService],
    },
    DigestService,
    PrismaService,
  ],
  exports: [AlertesService],
})
export class AlertesModule {}
