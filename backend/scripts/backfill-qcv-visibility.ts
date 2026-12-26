/**
 * Aligne les compteurs de visibilité des preuves (E6) sur les preuves déjà
 * stockées. Aucun statut, aucun score et aucune preuve n'est modifié : seuls
 * `exploitable_evidence_count` et `excluded_low_relevance_count` sont recalculés
 * à partir des preuves vérifiées et du seuil de pertinence du projet.
 *
 * Relançable sans effet (idempotent). Aucune suppression.
 *
 * Usage : DATABASE_URL=... npm run backfill:qcv -- [--dry-run]
 */
const { PrismaClient } = require('../generated/prisma');
export {};

const prisma = new PrismaClient();
const dryRun = process.argv.includes('--dry-run');

function minRelevanceFor(project) {
  const value = Number(project?.qcv_config?.min_relevance);
  if (Number.isFinite(value) && value > 0 && value <= 1) return value;
  const env = Number(process.env.QCV_MIN_RELEVANCE || 0.5);
  return Number.isFinite(env) && env > 0 && env <= 1 ? env : 0.5;
}

async function main() {
  const projects = await prisma.project.findMany({
    select: { id: true, qcv_config: true },
  });
  const configByProject = new Map<string, number>(
    projects.map((p) => [p.id, minRelevanceFor(p)]),
  );

  const evaluations = await prisma.hypothesisEvaluation.findMany({
    select: {
      id: true,
      hypothesis_id: true,
      project_id: true,
      verified_evidence_count: true,
      evidence_count: true,
      exploitable_evidence_count: true,
      excluded_low_relevance_count: true,
    },
  });

  let updated = 0;
  let unchanged = 0;

  for (const evaluation of evaluations) {
    const minRelevance =
      configByProject.get(evaluation.project_id) ?? minRelevanceFor(null);
    const evidences = await prisma.evidence.findMany({
      where: { hypothesis_id: evaluation.hypothesis_id, verified: true },
      select: { relevance: true, weight: true },
    });

    const verified = evidences.length;
    const exploitable = evidences.filter(
      (e) =>
        Number(e.relevance ?? 0) >= minRelevance && Number(e.weight) > 0,
    ).length;

    const next = {
      verified_evidence_count: verified,
      exploitable_evidence_count: exploitable,
      excluded_low_relevance_count: verified - exploitable,
    };

    const same =
      evaluation.verified_evidence_count === next.verified_evidence_count &&
      evaluation.exploitable_evidence_count ===
        next.exploitable_evidence_count &&
      evaluation.excluded_low_relevance_count ===
        next.excluded_low_relevance_count;

    if (same) {
      unchanged++;
      continue;
    }

    if (!dryRun) {
      await prisma.hypothesisEvaluation.update({
        where: { id: evaluation.id },
        data: next,
      });
    }
    updated++;
  }

  console.log(
    `${dryRun ? '[dry-run] ' : ''}${updated} évaluation(s) mise(s) à jour, ${unchanged} inchangée(s).`,
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
