/**
 * Backfill idempotent : complète EnrichedItem.hypothesis_id manquant.
 *
 * Source de vérité, par ordre de priorité :
 *   1. le plan de collecte porté par l'item enrichi (collection_plan_id) ;
 *   2. le plan de collecte du RawItem parent ;
 *   3. rien — la ligne est laissée telle quelle et comptée comme non résoluble.
 *
 * Aucune ligne n'est supprimée ou écrasée : seules les valeurs NULL sont
 * renseignées. Le script peut être relancé sans effet de bord.
 *
 * Usage :
 *   DATABASE_URL=postgresql://... node scripts/backfill-hypothesis-id.js
 *   (accepter --dry-run pour ne rien écrire)
 */
const { PrismaClient } = require('../generated/prisma');

const prisma = new PrismaClient();
const dryRun = process.argv.includes('--dry-run');

async function main() {
  const pending = await prisma.enrichedItem.findMany({
    where: { hypothesis_id: null },
    select: {
      id: true,
      processed_item_id: true,
      collection_plan_id: true,
    },
  });

  const processed = await prisma.processedItem.findMany({
    where: { id: { in: pending.map((p) => p.processed_item_id) } },
    select: {
      id: true,
      raw_item: { select: { collection_plan_id: true } },
    },
  });
  const planByProcessedId = new Map(
    processed.map((p) => [p.id, p.raw_item?.collection_plan_id || null]),
  );

  let resolved = 0;
  let unresolved = 0;

  for (const item of pending) {
    const planId =
      item.collection_plan_id ||
      planByProcessedId.get(item.processed_item_id) ||
      null;

    if (!planId) {
      unresolved++;
      continue;
    }

    const plan = await prisma.collectionPlan.findUnique({
      where: { id: planId },
      select: { hypothesis_id: true },
    });
    if (!plan?.hypothesis_id) {
      unresolved++;
      continue;
    }

    if (!dryRun) {
      await prisma.enrichedItem.update({
        where: { id: item.id },
        data: { hypothesis_id: plan.hypothesis_id },
      });
    }
    resolved++;
  }

  console.log(
    `[backfill] ${dryRun ? 'simulation' : 'écriture'} — ` +
      `${pending.length} ligne(s) sans hypothèse, ${resolved} résolue(s), ` +
      `${unresolved} non résoluble(s) (plan absent ou sans hypothèse).`,
  );
}

main()
  .catch((err) => {
    console.error('[backfill] échec :', err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
