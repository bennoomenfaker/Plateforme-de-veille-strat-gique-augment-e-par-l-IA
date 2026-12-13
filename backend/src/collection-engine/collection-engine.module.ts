import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { getJwtSecret } from '../auth/jwt-secret';
import { CollectionController } from './collection.controller';
import { CollectionManager } from './collection.manager';
import { RssService } from './connectors/rss.service';
import { WebService } from './connectors/web.service';
import { PdfScraperService } from './connectors/pdf-scraper.service';
import { KeywordFilter } from './filters/keyword.filter';
import { PrismaService } from '../prisma/prisma.service';
import {
  HostLimiter,
  PoliteHttp,
  RobotsCache,
} from '../common/http-politeness';

@Module({
  imports: [
    JwtModule.register({
      secret: getJwtSecret(),
      signOptions: { expiresIn: '1d' },
    }),
  ],
  controllers: [CollectionController],
  providers: [
    CollectionManager,
    RobotsCache,
    HostLimiter,
    PoliteHttp,
    RssService,
    WebService,
    PdfScraperService,
    KeywordFilter,
    PrismaService,
  ],
  exports: [CollectionManager],
})
export class CollectionEngineModule {}
