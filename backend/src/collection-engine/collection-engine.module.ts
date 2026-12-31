import { CollectionOverviewController } from './collection-overview.controller';
import { CollectionOverviewService } from './collection-overview.service';
import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { getJwtSecret } from '../auth/jwt-secret';
import { CollectionController } from './collection.controller';
import { CollectionManager } from './collection.manager';
import { RssService } from './connectors/rss.service';
import { WebService } from './connectors/web.service';
import { PdfScraperService } from './connectors/pdf-scraper.service';
import { BrowserService } from './connectors/browser.service';
import { SourceRouter } from './connectors/source-router.service';
import { ExternalSourcesService } from './connectors/external-sources.service';
import { ExternalIngestionService } from './connectors/external-ingestion.service';
import { ConnectedAccountsService } from './connectors/connected-accounts.service';
import { CollectionSimulationService } from './collection-simulation.service';
import { KeywordFilter } from './filters/keyword.filter';
import { BrowserSafety } from '../common/browser-safety';
import { PrismaService } from '../prisma/prisma.service';
import { AntivirusModule } from '../antivirus/antivirus.module';
import {
  HostLimiter,
  PoliteHttp,
  RobotsCache,
} from '../common/http-politeness';

@Module({
  imports: [
    AntivirusModule,
    JwtModule.register({
      secret: getJwtSecret(),
      signOptions: { expiresIn: '1d' },
    }),
  ],
  controllers: [CollectionOverviewController, CollectionController],
  providers: [
    CollectionOverviewService,
    CollectionManager,
    CollectionSimulationService,
    ExternalSourcesService,
    ExternalIngestionService,
    ConnectedAccountsService,
    RobotsCache,
    HostLimiter,
    PoliteHttp,
    RssService,
    WebService,
    PdfScraperService,
    BrowserSafety,
    BrowserService,
    SourceRouter,
    KeywordFilter,
    PrismaService,
  ],
  exports: [
    CollectionManager,
    CollectionSimulationService,
    ExternalSourcesService,
    ExternalIngestionService,
    ConnectedAccountsService,
  ],
})
export class CollectionEngineModule {}
