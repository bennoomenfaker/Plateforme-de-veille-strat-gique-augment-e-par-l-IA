/**
 * P7 — lot contrôlé de bout en bout (local uniquement).
 *
 * Ce script exécute la Phase 4 laissée bloquée par la passation Freebuff :
 *   1. crée un projet isolé `P7-E2E-<ts>` avec objectif/axe/hypothèse/plan ;
 *   2. sert un flux RSS local (aucune source externe) ;
 *   3. collecte réellement via `CollectionManager.runCollectionPlan` ;
 *   4. configure REQUIRED/CONTEXT/EXCLUDED + périmètre Tunisie + concurrent ;
 *   5. traite via `ProcessingService.processProject` (T-4.4/T-4.5/T-5.11/T-6.2) ;
 *   6. mesure le bruit via `NoiseService.getStats` ;
 *   7. compare chaque compteur aux lignes réellement persistées.
 *
 * Aucune donnée utilisateur n'est lue ni modifiée : le projet, l'utilisateur et
 * toutes les lignes créées portent l'identifiant `runId` et sont supprimés en
 * fin d'exécution, même en cas d'échec.
 *
 * Lancement :
 *   DATABASE_URL=postgresql://... npx ts-node -T scripts/p7-e2e-controlled-batch.ts
 */
import * as http from 'http';
import { PrismaClient } from '../generated/prisma';
import { PrismaService } from '../src/prisma/prisma.service';
import { RssService } from '../src/collection-engine/connectors/rss.service';
import { WebService } from '../src/collection-engine/connectors/web.service';
import { PdfScraperService } from '../src/collection-engine/connectors/pdf-scraper.service';
import { BrowserService } from '../src/collection-engine/connectors/browser.service';
import { SourceRouter } from '../src/collection-engine/connectors/source-router.service';
import { BrowserSafety } from '../src/common/browser-safety';
import {
  HostLimiter,
  PoliteHttp,
  RobotsCache,
} from '../src/common/http-politeness';
import { LocalStorageService } from '../src/storage/local-storage.service';
import { StorageSettings } from '../src/storage/storage.types';
import { DocumentExtractorService } from '../src/pdf-extraction/document-extractor.service';
import { PdfExtractorService } from '../src/pdf-extraction/pdf-extractor.service';
import { KeywordFilter } from '../src/collection-engine/filters/keyword.filter';
import { CollectionManager } from '../src/collection-engine/collection.manager';
import { OrgAccessService } from '../src/common/org-access.service';
import { QualificationService } from '../src/qualification/qualification.service';
import { ProcessingService } from '../src/processing/processing.service';
import { NoiseService } from '../src/noise/noise.service';
import { parseNoiseQuery } from '../src/noise/noise.dto';

const RUN_ID = `p7e2e-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const PROJECT_ID = `${RUN_ID}-proj`;
const USER_ID = `${RUN_ID}-user`;
const OBJECTIVE_ID = `${RUN_ID}-objective`;
const AXIS_ID = `${RUN_ID}-axis`;
const HYPOTHESIS_ID = `${RUN_ID}-hypothesis`;
const PLAN_ID = `${RUN_ID}-plan`;

const REQUIRED_KEYWORD = 'tourisme';
const CONTEXT_KEYWORD = 'hôtellerie';
const EXCLUDED_KEYWORD = 'pétrole';
const COMPETITOR = 'SunResorts';

const checks: Array<{ name: string; ok: boolean; detail: string }> = [];
function check(name: string, ok: boolean, detail: string) {
  checks.push({ name, ok, detail });
}

/** Corps long et réaliste (> 200 caractères) pour éviter le scraping. */
function longBody(core: string): string {
  return (
    core +
    ' Les acteurs du secteur poursuivent leurs discussions avec les autorités ' +
    'et les partenaires internationaux. Les professionnels attendent des ' +
    'clarifications sur le calendrier et sur les moyens engagés. Plusieurs ' +
    'projets pilotes doivent être présentés au cours des prochains mois et ' +
    'feront l’objet d’une évaluation indépendante.'
  );
}

const PERTINENT_BODY = longBody(
  'Le tourisme tunisien accélère sa transformation. Les groupes hôteliers ' +
    'investissent dans la rénovation de leurs établissements tandis que ' +
    'SunResorts annonce une nouvelle offre de séjours en Tunisie.',
);

const CONTEXT_BODY = longBody(
  'L’hôtellerie tunisienne mise sur la formation de ses équipes. Les ' +
    'établissements de Tunisie renforcent l’accueil et la qualité de service ' +
    'pour accompagner la reprise progressive de la demande.',
);

const EXCLUDED_BODY = longBody(
  'Le pétrole en Arabie saoudite dope les exportations. Les compagnies ' +
    'nationales augmentent leurs capacités et négocient de nouveaux contrats ' +
    'avec des acheteurs asiatiques.',
);

const NEAR_DUP_BODY = PERTINENT_BODY.replace(
  'transformation',
  'mutation',
).replace('SunResorts', 'SunResorts').replace(
  'rénovation',
  'modernisation',
);

const OFF_TOPIC_BODY = longBody(
  'La météo des prochains jours en France sera perturbée. Les prévisions ' +
    'annoncent des pluies sur la moitié nord et un refroidissement marqué ' +
    'des températures.',
);

const AD_BODY =
  'Contenu sponsorisé. Découvrez nos offres exclusives et réservez maintenant ' +
  'votre séjour. Profitez de promotions limitées et cliquez ici pour accéder ' +
  'à notre partenaire. Cette page commerciale présente les avantages de notre ' +
  'service et les conditions de réservation.';

interface FeedItem {
  slug: string;
  title: string;
  description: string;
  articleHtml: string;
  status?: number;
}

const ITEMS: FeedItem[] = [
  {
    slug: 'pertinent',
    title: 'Le tourisme tunisien accélère sa transformation',
    description: PERTINENT_BODY,
    articleHtml: '',
  },
  {
    slug: 'contextuel',
    title: 'L’hôtellerie tunisienne mise sur la formation',
    description: CONTEXT_BODY,
    articleHtml: '',
  },
  {
    slug: 'exclu',
    title: 'Le pétrole en Arabie saoudite dope les exportations',
    description: EXCLUDED_BODY,
    articleHtml: '',
  },
  {
    slug: 'titre-seul',
    title: 'Brève sans contenu sur le tourisme',
    description: '',
    articleHtml: '<html><body></body></html>',
  },
  {
    slug: 'quasi-doublon',
    title: 'Tourisme en Tunisie : une mutation accélérée',
    description: NEAR_DUP_BODY,
    articleHtml: '',
  },
  {
    slug: 'hors-sujet',
    title: 'La météo des prochains jours en France',
    description: OFF_TOPIC_BODY,
    articleHtml: '',
  },
  {
    slug: 'page-404',
    title: 'Ancienne page d’erreur',
    description: 'Page not found',
    articleHtml:
      '<html><body><h1>Page not found</h1><p>The requested URL was not found on this server.</p></body></html>',
    status: 404,
  },
  {
    slug: 'publicite',
    title: 'Contenu sponsorisé : découvrez nos offres',
    description: AD_BODY,
    articleHtml: '',
  },
];

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function xmlText(value: string): string {
  return `<![CDATA[${value.replace(/]]>/g, ']]]]><![CDATA[>')}]]>`;
}

function buildFeed(origin: string): string {
  const items = ITEMS.map((item) => {
    const link = `${origin}/articles/${item.slug}`;
    return [
      '<item>',
      `<title>${escapeXml(item.title)}</title>`,
      `<link>${escapeXml(link)}</link>`,
      `<guid isPermaLink="false">${RUN_ID}-${item.slug}</guid>`,
      `<pubDate>${new Date('2026-12-01T09:00:00Z').toUTCString()}</pubDate>`,
      `<description>${xmlText(item.description)}</description>`,
      '</item>',
    ].join('');
  }).join('');

  // Doublon exact : même titre et même lien que « pertinent ». Le hash
  // (title + link) est donc identique et la collecte doit le compter comme
  // doublon exact sans le persister.
  const duplicateLink = `${origin}/articles/${ITEMS[0].slug}`;
  const duplicate = [
    '<item>',
    `<title>${escapeXml(ITEMS[0].title)}</title>`,
    `<link>${escapeXml(duplicateLink)}</link>`,
    `<guid isPermaLink="false">${RUN_ID}-doublon-exact</guid>`,
    `<pubDate>${new Date('2026-12-01T09:05:00Z').toUTCString()}</pubDate>`,
    `<description>${xmlText('Copie exacte du premier article.')}</description>`,
    '</item>',
  ].join('');

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0"><channel>',
    `<title>Lot contrôlé P7 ${RUN_ID}</title>`,
    `<link>${origin}/</link>`,
    '<description>Flux local de validation, aucune source externe.</description>',
    items,
    duplicate,
    '</channel></rss>',
  ].join('');
}

function startServer(): Promise<{ server: http.Server; origin: string }> {
  const server = http.createServer((req, res) => {
    const url = req.url || '/';
    if (url === '/feed.xml') {
      res.writeHead(200, { 'Content-Type': 'application/rss+xml; charset=utf-8' });
      res.end(buildFeed(origin));
      return;
    }
    const match = url.match(/^\/articles\/([a-z0-9-]+)$/);
    if (match) {
      const item = ITEMS.find((entry) => entry.slug === match[1]);
      if (item) {
        res.writeHead(item.status || 200, {
          'Content-Type': 'text/html; charset=utf-8',
        });
        res.end(
          item.articleHtml ||
            `<html><body><article><p>${escapeXml(item.description)}</p></article></body></html>`,
        );
        return;
      }
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  });

  let origin = '';
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        reject(new Error('Adresse serveur HTTP illisible'));
        return;
      }
      origin = `http://127.0.0.1:${address.port}`;
      resolve({ server, origin });
    });
  });
}

async function cleanup(prisma: PrismaClient) {
  await prisma.documentQualification.deleteMany({ where: { project_id: PROJECT_ID } });
  await prisma.processedItem.deleteMany({ where: { project_id: PROJECT_ID } });
  await prisma.rawItem.deleteMany({ where: { project_id: PROJECT_ID } });
  await prisma.project.deleteMany({ where: { id: PROJECT_ID } });
  await prisma.user.deleteMany({ where: { id: USER_ID } });
}

async function main() {
  const { server, origin } = await startServer();
  const prisma = new PrismaClient();
  const prismaService = prisma as unknown as PrismaService;

  // Les connecteurs exigent désormais la couche de politesse (robots.txt,
  // limite par hôte, SSRF). Ce script local respecte donc robots.txt.
  const robotsCache = new RobotsCache();
  const hostLimiter = new HostLimiter();
  const politeHttp = new PoliteHttp(robotsCache, hostLimiter);
  const rss = new RssService(politeHttp);
  const web = new WebService(rss, politeHttp);

  // Stockage local isolé : aucun MinIO, aucun secret, aucun réseau objet.
  const storageSettings: StorageSettings = {
    provider: 'local',
    endpoint: '',
    port: 0,
    useSsl: false,
    accessKey: '',
    secretKey: '',
    bucket: '',
    region: '',
    presignTtlSeconds: 300,
    localRoot: process.cwd(),
    maxObjectBytes: 50 * 1024 * 1024,
  };
  const storageService = new LocalStorageService(storageSettings);
  const pdf = new PdfScraperService(politeHttp, storageService);
  const sourceRouter = new SourceRouter(
    web,
    new BrowserService(new BrowserSafety(), robotsCache),
  );
  const documents = new DocumentExtractorService(
    new PdfExtractorService(storageService),
  );
  const keywordFilter = new KeywordFilter();
  const orgAccess = new OrgAccessService(prismaService);
  const collection = new CollectionManager(
    prismaService,
    rss,
    web,
    pdf,
    sourceRouter,
    keywordFilter,
    orgAccess,
    documents,
    storageService,
    politeHttp,
  );
  const qualification = new QualificationService(prismaService);
  const processing = new ProcessingService(prismaService, qualification);
  const noise = new NoiseService(prismaService);

  const report: Record<string, unknown> = {
    run_id: RUN_ID,
    project_id: PROJECT_ID,
    plan_id: PLAN_ID,
    feed_origin: origin,
  };

  try {
    await cleanup(prisma);
    await prisma.$connect();

    // ── 1. Projet isolé, sans mot-clé ni périmètre pour ne pas filtrer. ──
    await prisma.user.create({
      data: {
        id: USER_ID,
        nom: `P7 E2E ${RUN_ID}`,
        email: `${RUN_ID}@example.test`,
        mot_de_passe: 'not-a-real-password',
        type_utilisateur: 'INDIVIDUEL',
      },
    });
    await prisma.project.create({
      data: {
        id: PROJECT_ID,
        nom: `P7 E2E ${RUN_ID}`,
        description: 'Lot contrôlé local P7 — aucune donnée de production.',
        keywords: [],
        owner_user_id: USER_ID,
        qualification_config: { auto_exclude: true },
      },
    });
    await prisma.projectObjective.create({
      data: {
        id: OBJECTIVE_ID,
        // « P7 » : moins de 5 caractères, donc ignoré comme terme de contexte
        // par `buildContextKeywords` — le filtre de collecte reste vide.
        content: 'P7',
        project_id: PROJECT_ID,
      },
    });
    await prisma.projectAxis.create({
      data: { id: AXIS_ID, name: 'Axe P7', objective_id: OBJECTIVE_ID },
    });
    await prisma.projectHypothesis.create({
      data: { id: HYPOTHESIS_ID, content: 'Hypothèse P7', axis_id: AXIS_ID },
    });
    await prisma.collectionPlan.create({
      data: {
        id: PLAN_ID,
        question: 'Quelles tendances pour le lot contrôlé P7 ?',
        hypothesis_id: HYPOTHESIS_ID,
        frequency: 'DAILY',
        is_active: true,
      },
    });
    await prisma.collectionPlanSource.create({
      data: {
        collection_plan_id: PLAN_ID,
        source_type: 'RSS',
        source_label: 'Flux local P7',
        source_url: `${origin}/feed.xml`,
        frequency: 'DAILY',
      },
    });

    // ── 2. Collecte réelle (sans filtre : aucun mot-clé ni périmètre). ──
    const collectResult = await collection.runCollectionPlan(PLAN_ID, USER_ID);
    report.collection = collectResult;
    check(
      'collecte : 8 documents uniques persistés',
      collectResult.collected === 8,
      `collected=${collectResult.collected}`,
    );
    check(
      'collecte : 1 doublon exact compté (non persisté)',
      collectResult.duplicates === 1,
      `duplicates=${collectResult.duplicates}`,
    );
    check(
      'collecte : aucune erreur de source',
      collectResult.failed === 0,
      `failed=${collectResult.failed}`,
    );

    // ── 3. Configuration de qualification APRÈS la collecte. ──
    const keywordData = [
      { phrase: REQUIRED_KEYWORD, group: 'REQUIRED' as const },
      { phrase: CONTEXT_KEYWORD, group: 'CONTEXT' as const },
      { phrase: EXCLUDED_KEYWORD, group: 'EXCLUDED' as const },
    ];
    for (const entry of keywordData) {
      await prisma.projectKeyword.create({
        data: {
          project_id: PROJECT_ID,
          phrase: entry.phrase,
          normalized_phrase: entry.phrase.toLowerCase(),
          group: entry.group,
          weight: 1,
          language: 'und',
          aliases: [],
          match_mode: 'WORD',
          source: 'MANUAL',
          is_active: true,
        },
      });
    }
    await prisma.projectPerimeter.create({
      data: {
        project_id: PROJECT_ID,
        name: 'Tunisie',
        type: 'GEOGRAPHIC',
        value: 'Tunisie',
        normalized_value: 'tunisie',
        aliases: [],
        level: 'COUNTRY',
        iso_code: 'TN',
        is_active: true,
      },
    });
    await prisma.competitor.create({
      data: {
        project_id: PROJECT_ID,
        name: COMPETITOR,
        normalized_name: COMPETITOR.toLowerCase(),
        aliases: [],
        type: 'DIRECT',
        is_active: true,
      },
    });

    // ── 4. Traitement + qualification automatique. ──
    const processResult = await processing.processProject(PROJECT_ID);
    report.processing = processResult;
    check(
      'traitement : 6 documents DONE et 2 SKIPPED',
      processResult.processed === 6 &&
        processResult.skipped === 2 &&
        processResult.failed === 0,
      JSON.stringify(processResult),
    );

    const processedItems = await prisma.processedItem.findMany({
      where: { project_id: PROJECT_ID },
      orderBy: { processed_at: 'asc' },
    });
    const qualifications = await prisma.documentQualification.findMany({
      where: { project_id: PROJECT_ID, superseded_by: { none: {} } },
    });
    const qualificationByItem = new Map(
      qualifications.map((row) => [row.processed_item_id, row]),
    );

    const perItem = processedItems.map((row) => {
      const metadata = (row.metadata || {}) as Record<string, any>;
      const decision = qualificationByItem.get(row.id);
      return {
        title: row.title,
        status: row.processing_status,
        error: row.error_message,
        quality: metadata.content_quality?.status ?? null,
        quality_reasons: metadata.content_quality?.reasons ?? null,
        duplicate: metadata.duplicate ?? null,
        advertisement: metadata.advertisement?.isAdvertisement ?? null,
        qualification: decision
          ? {
              decision: decision.decision,
              geo_decision: decision.geo_decision,
              reasons: (decision.reasons as any[])
                .filter((reason) => reason?.severity === 'DECISION')
                .map((reason) => reason.code),
            }
          : null,
        qualification_trace: metadata.qualification ?? null,
      };
    });
    report.items = perItem;

    const decisionCounts = { KEEP: 0, REVIEW: 0, EXCLUDE: 0 } as Record<
      string,
      number
    >;
    for (const row of qualifications) decisionCounts[row.decision] += 1;
    report.qualifications = {
      total: qualifications.length,
      counts: decisionCounts,
    };
    check(
      'qualification : 6 documents qualifiés (1 par DONE)',
      qualifications.length === 6,
      `qualified=${qualifications.length}`,
    );
    check(
      'qualification : KEEP=2, REVIEW=3, EXCLUDE=1',
      decisionCounts.KEEP === 2 &&
        decisionCounts.REVIEW === 3 &&
        decisionCounts.EXCLUDE === 1,
      JSON.stringify(decisionCounts),
    );

    const byTitle = (fragment: string) =>
      perItem.find((item) => (item.title || '').includes(fragment));

    check(
      'T-4.4 : la brève sans corps est SKIPPED/TITLE_ONLY',
      byTitle('Brève sans contenu')?.status === 'SKIPPED' &&
        byTitle('Brève sans contenu')?.quality === 'TITLE_ONLY',
      JSON.stringify(byTitle('Brève sans contenu')),
    );
    check(
      'T-4.4 : la page 404 est SKIPPED et marquée extraction échouée',
      byTitle('Ancienne page')?.status === 'SKIPPED' &&
        ['EXTRACTION_FAILED', 'TOO_SHORT'].includes(
          byTitle('Ancienne page')?.quality as string,
        ),
      JSON.stringify(byTitle('Ancienne page')),
    );
    check(
      'T-4.5 : le quasi-doublon est SUSPECTED',
      byTitle('mutation accélérée')?.duplicate?.status === 'SUSPECTED',
      JSON.stringify(byTitle('mutation accélérée')?.duplicate),
    );
    check(
      'T-6.2 : la publicité est détectée sans suppression',
      byTitle('Contenu sponsorisé')?.advertisement === true,
      JSON.stringify(byTitle('Contenu sponsorisé')),
    );

    // ── 5. Mesure du bruit et rapprochement avec les lignes réelles. ──
    const noiseResult = await noise.getStats(PROJECT_ID, {});
    report.noise = noiseResult;

    const expectedNoiseTotal = 7; // 1 doublon exact + 6 documents bruités uniques
    check(
      'bruit : documents vus = 8 persistés + 1 doublon exact',
      noiseResult.documents_seen === 9 && noiseResult.raw_items === 8,
      `documents_seen=${noiseResult.documents_seen}, raw_items=${noiseResult.raw_items}`,
    );
    check(
      'bruit : total = 7 (aucun document compté deux fois)',
      noiseResult.noise.total === expectedNoiseTotal,
      `noise.total=${noiseResult.noise.total}`,
    );
    check(
      'bruit : 1 doublon exact, 1 quasi-doublon, 2 incomplets, 1 pub, 2 hors périmètre',
      noiseResult.noise.by_category.exact_duplicates === 1 &&
        noiseResult.noise.by_category.near_duplicates === 1 &&
        noiseResult.noise.by_category.incomplete === 2 &&
        noiseResult.noise.by_category.advertisements === 1 &&
        noiseResult.noise.by_category.out_of_scope === 2,
      JSON.stringify(noiseResult.noise.by_category),
    );
    check(
      'bruit : aucune erreur technique comptée comme bruit',
      noiseResult.technical.processing_failures === 0 &&
        noiseResult.technical.qualification_failures === 0,
      JSON.stringify(noiseResult.technical),
    );
    check(
      'bruit : filtre par lot = même périmètre',
      await (async () => {
        const scoped = await noise.getStats(PROJECT_ID, { plan_id: PLAN_ID });
        return (
          scoped.documents_seen === 9 &&
          scoped.by_plan.length === 1 &&
          scoped.by_plan[0].plan_id === PLAN_ID
        );
      })(),
      'getStats(plan_id)',
    );
    check(
      'bruit : période inversée refusée par la validation HTTP',
      (() => {
        try {
          parseNoiseQuery({ from: '2026-03-01', to: '2026-02-01' });
          return false;
        } catch {
          return true;
        }
      })(),
      'parseNoiseQuery(from > to)',
    );
    check(
      'bruit : date non ISO refusée par la validation HTTP',
      (() => {
        try {
          parseNoiseQuery({ from: 'pas-une-date' });
          return false;
        } catch {
          return true;
        }
      })(),
      'parseNoiseQuery(from invalide)',
    );
    check(
      'bruit : lot étranger au projet refusé',
      await (async () => {
        try {
          await noise.getStats(PROJECT_ID, {
            plan_id: '00000000-0000-4000-8000-000000000000',
          });
          return false;
        } catch {
          return true;
        }
      })(),
      'getStats(plan étranger)',
    );

    report.qualification_summary = await qualification.summary(PROJECT_ID);
  } finally {
    try {
      await cleanup(prisma);
    } catch (error) {
      report.cleanup_error = (error as Error).message;
    }
    await prisma.$disconnect();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  console.log('\n===== RAPPORT P7 E2E =====');
  console.log(JSON.stringify(report, null, 2));
  console.log('\n===== CONTRÔLES =====');
  for (const item of checks) {
    console.log(`${item.ok ? 'OK  ' : 'FAIL'}  ${item.name}  (${item.detail})`);
  }
  const failed = checks.filter((item) => !item.ok);
  console.log(
    `\n${checks.length - failed.length}/${checks.length} contrôles réussis.`,
  );
  if (failed.length > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error('Échec du lot P7 E2E :', error);
  process.exitCode = 1;
});
