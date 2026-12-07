/**
 * P3.2 — Backfill idempotent des mots-clés de projet.
 *
 * Source : `Project.keywords` (String[]) — lecture seule, jamais modifiée.
 * Cible  : `ProjectKeyword` avec group=CONTEXT, source=BACKFILL, weight=1,
 *          language=und, aliases=[], match_mode=WORD, is_active=true.
 *
 * Règles :
 * - Ne jamais écraser une entrée existante (notamment MANUAL) : on ignore.
 * - Ne jamais supprimer de ligne.
 * - Idempotent : une seconde exécution ne crée aucun doublon.
 * - Normalisation identique au code existant `normalizeForMatch`
 *   (ai-enrichment.service.ts) : apostrophes/guillemets courbes normalisés,
 *   espaces compactés, trim, minuscules. Aucun retrait de diacritiques.
 *
 * Usage :
 *   DATABASE_URL=... node scripts/backfill-project-keywords.js            # dry-run
 *   DATABASE_URL=... node scripts/backfill-project-keywords.js --apply    # exécution
 */
const { PrismaClient } = require('../generated/prisma');

const prisma = new PrismaClient();
const apply = process.argv.includes('--apply');

/** Copie exacte de la règle existante (ai-enrichment.service.ts). */
function normalizeForMatch(value) {
  return (value || '')
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

async function main() {
  const projects = await prisma.project.findMany({
    select: { id: true, nom: true, keywords: true },
  });

  const existing = await prisma.projectKeyword.findMany({
    select: {
      project_id: true,
      normalized_phrase: true,
      group: true,
      language: true,
      source: true,
    },
  });

  const existingKey = (projectId, normalized, group, language) =>
    `${projectId}\u0000${normalized}\u0000${group}\u0000${language}`;
  const existingByProjectNormalized = new Map();
  const existingExact = new Set();
  for (const row of existing) {
    existingExact.add(
      existingKey(
        row.project_id,
        row.normalized_phrase,
        row.group,
        row.language,
      ),
    );
    const key = `${row.project_id}\u0000${row.normalized_phrase}`;
    if (!existingByProjectNormalized.has(key)) {
      existingByProjectNormalized.set(key, []);
    }
    existingByProjectNormalized.get(key).push(row);
  }

  const summary = {
    projects_scanned: projects.length,
    keywords_source: 0,
    empty_ignored: 0,
    duplicate_in_batch: 0,
    already_present: 0,
    protected_manual: 0,
    conflicts_skipped: 0,
    to_create: 0,
    created: 0,
  };
  const toCreate = [];
  const seenInBatch = new Set();

  for (const project of projects) {
    for (const raw of project.keywords || []) {
      summary.keywords_source += 1;
      const phrase = String(raw ?? '').trim();
      const normalized = normalizeForMatch(phrase);
      if (!normalized) {
        summary.empty_ignored += 1;
        continue;
      }

      const batchKey = `${project.id}\u0000${normalized}`;
      if (seenInBatch.has(batchKey)) {
        summary.duplicate_in_batch += 1;
        continue;
      }
      seenInBatch.add(batchKey);

      const sameNormalized = existingByProjectNormalized.get(batchKey) || [];
      if (sameNormalized.length > 0) {
        const sameTarget = existingExact.has(
          existingKey(project.id, normalized, 'CONTEXT', 'und'),
        );
        const hasManual = sameNormalized.some((r) => r.source === 'MANUAL');
        const hasDifferentGroupOrLanguage = sameNormalized.some(
          (r) => r.group !== 'CONTEXT' || r.language !== 'und',
        );

        if (hasManual) {
          summary.protected_manual += 1;
        } else if (sameTarget) {
          summary.already_present += 1;
        } else if (hasDifferentGroupOrLanguage) {
          summary.conflicts_skipped += 1;
        } else {
          summary.already_present += 1;
        }
        continue;
      }

      toCreate.push({
        project_id: project.id,
        phrase,
        normalized_phrase: normalized,
        group: 'CONTEXT',
        weight: 1,
        language: 'und',
        aliases: [],
        match_mode: 'WORD',
        source: 'BACKFILL',
        is_active: true,
      });
      summary.to_create += 1;
    }
  }

  if (apply && toCreate.length > 0) {
    await prisma.$transaction(async (tx) => {
      for (const data of toCreate) {
        await tx.projectKeyword.create({ data });
        summary.created += 1;
      }
    });
  }

  console.log(JSON.stringify({ mode: apply ? 'APPLY' : 'DRY_RUN', ...summary }, null, 2));

  if (!apply) {
    console.log('Aucune écriture (dry-run). Relancer avec --apply pour exécuter.');
  }
}

main()
  .catch((error) => {
    console.error('BACKFILL_FAILED:', error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
