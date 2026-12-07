/**
 * Reconstitution idempotente des tentatives d'enrichissement (P1/P2).
 *
 * La table EnrichmentAttempt a été introduite après le run `force` qui a
 * laissé 7 articles en échec réseau. Ce script reconstruit l'état réel
 * observable :
 *   - article en analysis_version >= 2  -> SUCCESS ;
 *   - article resté en version 1        -> FAILED_RETRYABLE (ETIMEDOUT) ;
 *   - article sans analyse              -> PENDING.
 *
 * Il ne modifie aucune analyse et ne supprime rien. Relançable sans effet.
 *
 * Usage : DATABASE_URL=... node scripts/backfill-enrichment-attempts.js [--dry-run]
 */
const { PrismaClient } = require('../generated/prisma');

const prisma = new PrismaClient();
const dryRun = process.argv.includes('--dry-run');

async function main() {
  const projectIds = (
    await prisma.project.findMany({ select: { id: true } })
  ).map((p) => p.id);

  let created = 0;
  let skipped = 0;

  for (const projectId of projectIds) {
    const job = await prisma.aiEnrichmentJob.findFirst({
      where: { project_id: projectId },
      orderBy: { created_at: 'desc' },
    });
    if (!job) continue;

    const items = await prisma.processedItem.findMany({
      where: { project_id: projectId },
      select: { id: true },
    });

    for (const item of items) {
      const existing = await prisma.enrichmentAttempt.count({
        where: { processed_item_id: item.id },
      });
      if (existing > 0) {
        skipped++;
        continue;
      }

      const enriched = await prisma.enrichedItem.findUnique({
        where: { processed_item_id: item.id },
        select: { analysis_version: true },
      });

      let status = 'PENDING';
      let analysisVersion = null;
      let error = null;
      if (enriched) {
        if ((enriched.analysis_version || 1) >= 2) {
          status = 'SUCCESS';
          analysisVersion = enriched.analysis_version;
        } else {
          status = 'FAILED_RETRYABLE';
          error =
            'Reconstitution : échec réseau Groq ETIMEDOUT pendant le run force, avant introduction de la table EnrichmentAttempt.';
        }
      }

      if (!dryRun) {
        await prisma.enrichmentAttempt.create({
          data: {
            job_id: job.id,
            project_id: projectId,
            processed_item_id: item.id,
            status,
            attempt: 1,
            analysis_version: analysisVersion,
            error,
          },
        });
      }
      created++;
    }
  }

  console.log(
    `[backfill:attempts] ${dryRun ? 'simulation' : 'écriture'} — ` +
      `${created} tentative(s) créée(s), ${skipped} article(s) déjà suivi(s).`,
  );
}

main()
  .catch((err) => {
    console.error('[backfill:attempts] échec :', err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
