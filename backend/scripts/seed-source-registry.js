/**
 * Seed idempotent du registre de fiabilité des sources (P2).
 *
 * Chaque note A–E est justifiée par écrit et versionnée. Relancer le script
 * ne crée pas de doublon : si la note et la justification sont identiques,
 * rien n'est modifié ; sinon la version est incrémentée et l'ancienne valeur
 * est conservée dans SourceRegistryHistory.
 *
 * Usage :
 *   DATABASE_URL=postgresql://... node scripts/seed-source-registry.js
 *   (--dry-run pour simuler)
 *
 * Aucun DELETE, aucun DROP.
 */
const { PrismaClient } = require('../generated/prisma');

const prisma = new PrismaClient();
const dryRun = process.argv.includes('--dry-run');

const GRADE_SCORES = { A: 0.9, B: 0.75, C: 0.6, D: 0.4, E: 0.2 };

const SOURCES = [
  {
    domain: 'leconomistemaghrebin.com',
    name: "L'Économiste Maghrébin",
    category: 'MEDIA',
    reliability_grade: 'C',
    authority:
      "Presse économique et politique maghrébine en ligne, articles signés et datés.",
    expertise: 'Économie, finance, tourisme, énergie, actualité régionale.',
    justification:
      "Média économique généraliste en ligne, avec articles signés et datés. Ce n'est ni une source primaire ni un organisme officiel : note C provisoire, à valider par l'analyste du projet.",
    is_official: false,
  },
  {
    domain: 'leaders.com.tn',
    name: 'Leaders',
    category: 'MEDIA',
    reliability_grade: 'C',
    authority: 'Média économique tunisien en ligne, articles signés et datés.',
    expertise: 'Économie, politique, société, entreprises tunisiennes.',
    justification:
      "Média économique tunisien en ligne, articles signés. Ni source primaire ni organisme officiel : note C provisoire, à valider par l'analyste du projet.",
    is_official: false,
  },
  {
    domain: 'legislation.tn',
    name: 'Portail juridique tunisien',
    category: 'OFFICIAL',
    reliability_grade: 'A',
    authority: 'Portail gouvernemental publiant les textes juridiques.',
    expertise: 'Lois, décrets, arrêtés, textes réglementaires.',
    justification:
      "Portail officiel de l'État tunisien diffusant les textes juridiques : source primaire pour la veille réglementaire. Sa fiabilité d'émission ne garantit pas l'exactitude de chaque reprise par un tiers.",
    is_official: true,
  },
  {
    domain: 'ins.tn',
    name: 'Institut National de la Statistique (Tunisie)',
    category: 'OFFICIAL',
    reliability_grade: 'A',
    authority: 'Institut public tunisien produisant les statistiques officielles.',
    expertise: 'Indicateurs démographiques, économiques et sociaux.',
    justification:
      "Institut national officiel produisant les statistiques publiques : source primaire pour les indicateurs chiffrés. Chaque publication doit rester datée et citée.",
    is_official: true,
  },
];

async function main() {
  let created = 0;
  let updated = 0;
  let unchanged = 0;

  for (const input of SOURCES) {
    const existing = await prisma.sourceRegistry.findUnique({
      where: { domain: input.domain },
    });
    const score = GRADE_SCORES[input.reliability_grade];

    if (!existing) {
      if (!dryRun) {
        await prisma.sourceRegistry.create({
          data: {
            ...input,
            reliability_score: score,
            version: 1,
            history: {
              create: {
                version: 1,
                reliability_grade: input.reliability_grade,
                reliability_score: score,
                justification: input.justification,
              },
            },
          },
        });
      }
      created++;
      continue;
    }

    const same =
      existing.reliability_grade === input.reliability_grade &&
      existing.justification === input.justification &&
      existing.category === input.category;
    if (same) {
      unchanged++;
      continue;
    }

    if (!dryRun) {
      const nextVersion = existing.version + 1;
      await prisma.sourceRegistry.update({
        where: { id: existing.id },
        data: {
          ...input,
          reliability_score: score,
          version: nextVersion,
          last_evaluated_at: new Date(),
          history: {
            create: {
              version: nextVersion,
              reliability_grade: input.reliability_grade,
              reliability_score: score,
              justification: input.justification,
            },
          },
        },
      });
    }
    updated++;
  }

  console.log(
    `[seed:source-registry] ${dryRun ? 'simulation' : 'écriture'} — ` +
      `${created} créée(s), ${updated} mise(s) à jour, ${unchanged} inchangée(s).`,
  );
}

main()
  .catch((err) => {
    console.error('[seed:source-registry] échec :', err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
