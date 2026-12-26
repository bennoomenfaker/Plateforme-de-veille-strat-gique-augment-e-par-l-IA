import { createHash } from 'node:crypto';
import { PrismaClient } from '../generated/prisma';

type SeedFrequency = 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'ON_DEMAND';
type SeedMonitoringType =
  'REGULATORY_LEGAL' | 'COMPETITIVE' | 'STRATEGIC' | 'TECHNOLOGICAL';

type SeedSource = {
  key: string;
  label: string;
  url: string;
  sourceType?: 'WEB' | 'RSS';
  referenceUrl?: string;
  frequency: SeedFrequency;
  verificationNote: string;
};

type SeedPlan = {
  key: string;
  question: string;
  frequency: SeedFrequency;
  keywords: string[];
  sources: SeedSource[];
};

type SeedProject = {
  key: string;
  nom: string;
  description: string;
  problematique: string;
  monitoring_type: SeedMonitoringType;
  keywords: string[];
  frequency: SeedFrequency;
  objective: string;
  axisName: string;
  axisDescription: string;
  hypothesis: string;
  plans: SeedPlan[];
};

const projects: SeedProject[] = [
  {
    key: 'reglementation-telecom-numerique-tunisie',
    nom: 'Veille réglementaire — télécommunications et numérique en Tunisie',
    description:
      'Suivi des publications officielles susceptibles d’affecter les opérateurs télécoms, les services numériques et les acteurs économiques en Tunisie.',
    problematique:
      'Quels textes officiels et décisions de régulation peuvent modifier les obligations et conditions d’activité du secteur numérique tunisien ?',
    monitoring_type: 'REGULATORY_LEGAL',
    keywords: [
      'JORT',
      'Journal officiel de la République tunisienne',
      'télécommunications',
      'régulation télécom',
      'protection des données',
      'services numériques',
      'هيئة الاتصالات',
    ],
    frequency: 'WEEKLY',
    objective:
      'Repérer et qualifier les évolutions réglementaires tunisiennes pertinentes pour les activités télécoms et numériques.',
    axisName: 'Textes officiels et décisions sectorielles',
    axisDescription:
      'Publications du JORT et informations de l’autorité sectorielle; les textes juridiques et échéances doivent être confirmés à partir de leur publication officielle.',
    hypothesis:
      'Des évolutions publiées au JORT ou par les autorités sectorielles peuvent créer de nouvelles obligations, échéances ou opportunités pour les acteurs du numérique.',
    plans: [
      {
        key: 'textes-officiels',
        question:
          'Quelles nouvelles publications officielles touchent aux télécommunications, aux services numériques ou à leur cadre légal en Tunisie ?',
        frequency: 'WEEKLY',
        keywords: [
          'JORT',
          'décret',
          'loi',
          'arrêté',
          'télécommunications',
          'numérique',
        ],
        sources: [
          {
            key: 'jort',
            label: 'IORT — Journal officiel de la République tunisienne (JORT)',
            url: 'https://www.iort.tn/',
            frequency: 'DAILY',
            verificationNote:
              'Portail officiel consulté : rubriques JORT, recherche et numéros récents observés. Aucun RSS/API vérifié; langue surtout arabe. Tester l’accès aux documents et le collecteur avant activation.',
          },
          {
            key: 'int-lois',
            label: 'INT — flux RSS général (actualités et annonces)',
            url: 'https://www.intt.tn/fr/rss.php',
            sourceType: 'RSS',
            referenceUrl: 'https://www.intt.tn/fr/index-les-lois-263-331.html',
            frequency: 'WEEKLY',
            verificationNote:
              'Flux officiel vérifié avec des entrées datées, mais général et non dédié aux lois. La page « Les lois » a été consultée mais son contenu était partiellement bruité; vérifier chaque texte au JORT avant qualification.',
          },
        ],
      },
    ],
  },
  {
    key: 'concurrence-offres-telecom-tunisie',
    nom: 'Veille concurrentielle — offres télécoms en Tunisie',
    description:
      'Suivi comparatif des annonces et offres publiées par les opérateurs télécoms tunisiens, sans préjuger de leur disponibilité ou de leurs conditions commerciales.',
    problematique:
      'Comment les opérateurs télécoms font-ils évoluer leurs offres mobiles, internet fixe, fibre et services aux entreprises sur le marché tunisien ?',
    monitoring_type: 'COMPETITIVE',
    keywords: [
      'offre mobile',
      'internet fixe',
      'fibre optique',
      '5G',
      'forfait',
      'Tunisie Telecom',
      'Orange Tunisie',
      'opérateurs télécoms',
    ],
    frequency: 'WEEKLY',
    objective:
      'Comparer les évolutions publiquement annoncées des offres, services et priorités commerciales des opérateurs.',
    axisName: 'Offres, services et annonces des opérateurs',
    axisDescription:
      'Pages d’actualités publiques des opérateurs; les tarifs et conditions doivent être contrôlés sur les pages produit avant toute comparaison.',
    hypothesis:
      'Les annonces publiques des opérateurs peuvent signaler des changements de gamme, de couverture ou de positionnement commercial.',
    plans: [
      {
        key: 'annonces-operateurs',
        question:
          'Quelles nouvelles offres, extensions de services ou annonces commerciales sont publiées par les opérateurs télécoms suivis ?',
        frequency: 'WEEKLY',
        keywords: [
          'offre',
          'lancement',
          'mobile',
          'fibre',
          'internet',
          'entreprise',
        ],
        sources: [
          {
            key: 'tunisie-telecom-actualites',
            label: 'Tunisie Telecom — actualités',
            url: 'https://www.tunisietelecom.tn/particulier/actualite/',
            frequency: 'WEEKLY',
            verificationNote:
              'Page d’actualités de l’opérateur; vérifier les pages produit pour les prix, critères d’éligibilité et dates de validité.',
          },
          {
            key: 'orange-tunisie-actualites',
            label: 'Orange Tunisie — actualités',
            url: 'https://www.orange.tn/actualites',
            frequency: 'WEEKLY',
            verificationNote:
              'Page d’actualités de l’opérateur; vérifier les pages produit pour les prix, critères d’éligibilité et dates de validité.',
          },
        ],
      },
    ],
  },
  {
    key: 'indicateurs-strategiques-economie-tunisie',
    nom: 'Veille stratégique — indicateurs économiques et monétaires en Tunisie',
    description:
      'Suivi de publications statistiques et monétaires publiques pour éclairer la planification stratégique et les hypothèses de marché.',
    problematique:
      'Quelles évolutions économiques et monétaires documentées peuvent influer sur la demande, l’investissement et les choix stratégiques des organisations en Tunisie ?',
    monitoring_type: 'STRATEGIC',
    keywords: [
      'indicateurs économiques',
      'inflation',
      'conjoncture',
      'investissement',
      'statistiques Tunisie',
      'Banque Centrale de Tunisie',
      'INS',
    ],
    frequency: 'WEEKLY',
    objective:
      'Surveiller des indicateurs publics de contexte et distinguer les publications statistiques des interprétations stratégiques.',
    axisName: 'Conjoncture, statistiques et politique monétaire',
    axisDescription:
      'Publications de l’INS et de la Banque Centrale de Tunisie, à interpréter avec leur période, définition et méthodologie.',
    hypothesis:
      'Les séries et analyses publiées par les institutions statistiques et monétaires peuvent modifier les hypothèses de planification, sous réserve de comparer des périodes et définitions cohérentes.',
    plans: [
      {
        key: 'conjoncture-statistiques',
        question:
          'Quelles nouvelles publications, séries ou analyses de conjoncture tunisiennes sont disponibles et quelle période couvrent-elles ?',
        frequency: 'WEEKLY',
        keywords: [
          'statistiques',
          'conjoncture',
          'prix',
          'inflation',
          'monétaire',
          'économie',
        ],
        sources: [
          {
            key: 'ins-publications',
            label: 'Institut National de la Statistique — publications',
            url: 'https://www.ins.tn/publication',
            frequency: 'WEEKLY',
            verificationNote:
              'Page officielle Publications consultée; elle liste des publications, dates, résumés et liens vers les notices. Contrôler la période, la définition et la langue de chaque série.',
          },
          {
            key: 'bct',
            label: 'Banque Centrale de Tunisie — site institutionnel',
            url: 'https://www.bct.gov.tn/bct/siteprod/index.jsp',
            frequency: 'WEEKLY',
            verificationNote:
              'Site institutionnel de la BCT; préciser par revue humaine les pages de publications pertinentes avant activation.',
          },
        ],
      },
    ],
  },
  {
    key: 'technologies-cybersecurite-tunisie',
    nom: 'Veille technologique — cybersécurité en Tunisie',
    description:
      'Suivi des communications publiques sur la cybersécurité et les technologies numériques, avec priorité aux organismes publics compétents.',
    problematique:
      'Quelles recommandations, annonces ou évolutions technologiques publiques sont susceptibles d’affecter la sécurité et l’adoption des services numériques en Tunisie ?',
    monitoring_type: 'TECHNOLOGICAL',
    keywords: [
      'cybersécurité',
      'cybermenace',
      'vulnérabilité',
      'CERT',
      'transformation numérique',
      'cloud',
      'intelligence artificielle',
      'ANCS',
    ],
    frequency: 'WEEKLY',
    objective:
      'Repérer des avis et publications publics sur la cybersécurité, en conservant la distinction entre annonce, recommandation et incident confirmé.',
    axisName: 'Avis et publications de cybersécurité',
    axisDescription:
      'Flux public de l’ANCS; les publications constituent des sources à examiner, pas des incidents vérifiés ni des avis nécessairement applicables à une organisation donnée.',
    hypothesis:
      'Les avis et communications institutionnels peuvent signaler des enjeux technologiques à évaluer par les équipes concernées, sans constituer à eux seuls une preuve d’incident pour une organisation.',
    plans: [
      {
        key: 'alertes-et-actualites-cyber',
        question:
          'Quels avis, recommandations ou éléments d’actualité liés à la cybersécurité sont publiés par l’ANCS ?',
        frequency: 'WEEKLY',
        keywords: [
          'cybersécurité',
          'avis',
          'recommandation',
          'vulnérabilité',
          'numérique',
        ],
        sources: [
          {
            key: 'ancs-actualites',
            label: 'ANCS — flux RSS des actualités et annonces',
            url: 'https://www.ancs.tn/fr/fluxrss.xml',
            sourceType: 'RSS',
            referenceUrl: 'https://www.ancs.tn/fr/actualites',
            frequency: 'WEEKLY',
            verificationNote:
              'Flux RSS officiel vérifié avec des entrées datées, qui mêlent actualités, annonces et publications. Ouvrir la page d’origine et vérifier la portée avant de qualifier une information comme avis cyber.',
          },
        ],
      },
    ],
  },
];

function stableId(key: string): string {
  const urlNamespace = Buffer.from('6ba7b8119dad11d180b400c04fd430c8', 'hex');
  const digest = createHash('sha1')
    .update(urlNamespace)
    .update(`veilleai-demo-seed-v1:${key}`)
    .digest();
  const bytes = Buffer.from(digest.subarray(0, 16));
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function assertLocalSeedTarget(): string {
  if (process.env.NODE_ENV?.toLowerCase() === 'production') {
    throw new Error('Seed refusé : NODE_ENV=production.');
  }
  if (!['local', 'test'].includes(process.env.VEILLEAI_SEED_ENV || '')) {
    throw new Error(
      'Seed refusé : définir VEILLEAI_SEED_ENV=local ou test après avoir contrôlé la base cible.',
    );
  }
  if (process.env.VEILLEAI_ALLOW_SEED !== '1') {
    throw new Error(
      'Seed refusé : définir VEILLEAI_ALLOW_SEED=1 pour confirmer explicitement l’écriture.',
    );
  }

  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error('Seed refusé : DATABASE_URL est absent.');

  let hostname: string;
  try {
    hostname = new URL(databaseUrl).hostname.toLowerCase();
  } catch {
    throw new Error('Seed refusé : DATABASE_URL ne peut pas être interprété.');
  }
  const localHosts = new Set([
    'localhost',
    '127.0.0.1',
    '::1',
    'postgres',
    'db',
  ]);
  const isLocalHost =
    localHosts.has(hostname) ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.test');
  if (!isLocalHost) {
    throw new Error(
      `Seed refusé : l’hôte de base « ${hostname} » n’est pas local. Aucune écriture n’a été tentée.`,
    );
  }
  return hostname;
}

async function main(): Promise<void> {
  const databaseHost = assertLocalSeedTarget();
  const ownerUserId = process.env.VEILLEAI_SEED_OWNER_USER_ID?.trim();
  if (!ownerUserId) {
    throw new Error(
      'Seed refusé : VEILLEAI_SEED_OWNER_USER_ID doit désigner un utilisateur existant.',
    );
  }
  const prisma = new PrismaClient();

  try {
    await prisma.$transaction(async (tx) => {
      const owner = await tx.user.findUnique({
        where: { id: ownerUserId },
        select: { id: true },
      });
      if (!owner) {
        throw new Error(
          'VEILLEAI_SEED_OWNER_USER_ID ne correspond à aucun utilisateur existant.',
        );
      }

      for (const project of projects) {
        const projectId = stableId(`${project.key}:project`);
        const objectiveId = stableId(`${project.key}:objective`);
        const axisId = stableId(`${project.key}:axis`);
        const hypothesisId = stableId(`${project.key}:hypothesis`);

        await tx.project.upsert({
          where: { id: projectId },
          create: {
            id: projectId,
            nom: project.nom,
            description: project.description,
            problematique: project.problematique,
            monitoring_type: project.monitoring_type,
            keywords: project.keywords,
            frequency: project.frequency,
            owner_user_id: ownerUserId,
          },
          update: {
            nom: project.nom,
            description: project.description,
            problematique: project.problematique,
            monitoring_type: project.monitoring_type,
            keywords: project.keywords,
            frequency: project.frequency,
            owner_user_id: ownerUserId,
          },
        });

        await tx.projectObjective.upsert({
          where: { id: objectiveId },
          create: {
            id: objectiveId,
            content: project.objective,
            priority: 1,
            project_id: projectId,
          },
          update: {
            content: project.objective,
            priority: 1,
            project_id: projectId,
          },
        });

        await tx.projectAxis.upsert({
          where: { id: axisId },
          create: {
            id: axisId,
            name: project.axisName,
            description: project.axisDescription,
            priority: 1,
            objective_id: objectiveId,
          },
          update: {
            name: project.axisName,
            description: project.axisDescription,
            priority: 1,
            objective_id: objectiveId,
          },
        });

        await tx.projectHypothesis.upsert({
          where: { id: hypothesisId },
          create: {
            id: hypothesisId,
            content: project.hypothesis,
            priority: 1,
            statut: 'OPEN',
            axis_id: axisId,
          },
          update: {
            content: project.hypothesis,
            priority: 1,
            axis_id: axisId,
          },
        });

        for (const plan of project.plans) {
          const planId = stableId(`${project.key}:${plan.key}:plan`);
          await tx.collectionPlan.upsert({
            where: { id: planId },
            create: {
              id: planId,
              question: plan.question,
              priority: 1,
              frequency: plan.frequency,
              is_active: false,
              next_run_at: null,
              hypothesis_id: hypothesisId,
            },
            update: {
              question: plan.question,
              priority: 1,
              frequency: plan.frequency,
              is_active: false,
              next_run_at: null,
              hypothesis_id: hypothesisId,
            },
          });

          for (const keyword of plan.keywords) {
            const keywordId = stableId(
              `${project.key}:${plan.key}:keyword:${keyword.toLocaleLowerCase('fr')}`,
            );
            await tx.collectionPlanKeyword.upsert({
              where: { id: keywordId },
              create: {
                id: keywordId,
                keyword,
                keyword_type: 'PRINCIPAL',
                collection_plan_id: planId,
              },
              update: {
                keyword,
                keyword_type: 'PRINCIPAL',
                collection_plan_id: planId,
              },
            });
          }

          for (const source of plan.sources) {
            const sourceId = stableId(
              `${project.key}:${plan.key}:source:${source.key}`,
            );
            const sourceType = source.sourceType || 'WEB';
            const metadata = {
              seed_version: 1,
              source_kind: 'public_official_source',
              review_state: 'review_before_activation',
              automatic_collection_enabled: false,
              verification_note: source.verificationNote,
              ...(source.referenceUrl
                ? { reference_page_url: source.referenceUrl }
                : {}),
            };
            await tx.collectionPlanSource.upsert({
              where: { id: sourceId },
              create: {
                id: sourceId,
                source_type: sourceType,
                source_label: source.label,
                source_url: source.url,
                frequency: source.frequency,
                metadata,
                collection_plan_id: planId,
              },
              update: {
                source_type: sourceType,
                source_label: source.label,
                source_url: source.url,
                frequency: source.frequency,
                metadata,
                collection_plan_id: planId,
              },
            });
          }
        }
      }
    });

    console.log(
      `Seed VeilleAI terminé sur l’hôte local « ${databaseHost} » : ${projects.length} projets, ${projects.reduce((sum, project) => sum + project.plans.length, 0)} plans. Les plans de collecte restent désactivés.`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error('Échec du seed VeilleAI :', error);
  process.exitCode = 1;
});
