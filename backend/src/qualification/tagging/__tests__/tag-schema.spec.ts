import { readFileSync, existsSync } from 'fs';
import { resolve } from 'path';

const BACKEND_ROOT = resolve(__dirname, '../../../..');
const SCHEMA_PATH = resolve(BACKEND_ROOT, 'prisma/schema.prisma');
const MIGRATION_DIR = resolve(
  BACKEND_ROOT,
  'prisma/migrations/20261210120000_t5_10_information_tags_and_evidence_offsets',
);
const MIGRATION_PATH = resolve(MIGRATION_DIR, 'migration.sql');

const schema = readFileSync(SCHEMA_PATH, 'utf8');

function block(kind: 'model' | 'enum', name: string): string {
  const match = schema.match(
    new RegExp(`${kind}\\s+${name}\\s*\\{([\\s\\S]*?)\\n\\}`, 'm'),
  );
  if (!match) throw new Error(`${kind} ${name} introuvable dans le schéma`);
  return match[1];
}

function enumValues(name: string): string[] {
  return block('enum', name)
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('//') && !line.startsWith('///'));
}

describe('schéma Prisma — dimensions et contraintes T-5.10', () => {
  it('déclare les huit dimensions de la convention, sans doublon', () => {
    expect(enumValues('TagDimension')).toEqual([
      'NATURE',
      'SIGNAL_STRENGTH',
      'ORIENTATION',
      'EFFECT_TYPE',
      'THEME',
      'ATTACHMENT',
      'TEMPORALITY',
      'REVIEW_STATUS',
    ]);
  });

  it('déclare les origines et cibles attendues', () => {
    expect(enumValues('TagSource')).toEqual(['LLM', 'ANALYST', 'RULE']);
    expect(enumValues('TagTargetType')).toEqual([
      'OBJECTIF',
      'AXE',
      'HYPOTHESE',
      'QUESTION',
    ]);
  });

  it('ajoute les offsets nullables sur Evidence', () => {
    const evidence = block('model', 'Evidence');
    expect(evidence).toMatch(/paragraph_index\s+Int\?/);
    expect(evidence).toMatch(/char_start\s+Int\?/);
    expect(evidence).toMatch(/char_end\s+Int\?/);
    expect(evidence).toMatch(/page_number\s+Int\?/);
  });

  it('rend Evidence ciblable par une FK composite projet + id', () => {
    expect(block('model', 'Evidence')).toContain('@@unique([project_id, id])');
  });

  it('isole InformationTag par FK composite vers Evidence du même projet', () => {
    const tag = block('model', 'InformationTag');
    expect(tag).toMatch(
      /evidence\s+Evidence\s+@relation\(fields:\s*\[project_id,\s*evidence_id\],\s*references:\s*\[project_id,\s*id\]/,
    );
    expect(tag).toContain('@@index([project_id, dimension])');
    expect(tag).toContain('@@index([project_id, tag_value])');
  });

  it('garantit l’unicité d’une étiquette et la cohérence de définition', () => {
    const tag = block('model', 'InformationTag');
    expect(tag).toContain(
      '@@unique([evidence_id, dimension, tag_value, target_id])',
    );
    expect(tag).toMatch(
      /definition\s+ProjectTagDefinition\?\s+@relation\(fields:\s*\[project_id,\s*definition_id,\s*dimension\],\s*references:\s*\[project_id,\s*id,\s*dimension\]/,
    );
  });

  it('définit les valeurs autorisées par projet sans duplication de modèle', () => {
    const definition = block('model', 'ProjectTagDefinition');
    expect(definition).toContain(
      '@@unique([project_id, dimension, normalized_value])',
    );
    expect(definition).toContain('@@unique([project_id, id, dimension])');
    expect(definition).toContain(
      '@@index([project_id, dimension, is_active])',
    );
    expect(definition).toContain('aliases');
    expect(definition).toContain('description');
    expect(definition).toContain('category');
  });

  it('branche les nouvelles relations sur Project', () => {
    const project = block('model', 'Project');
    expect(project).toContain('tagDefinitions ProjectTagDefinition[]');
    expect(project).toContain('informationTags InformationTag[]');
  });
});

describe('migration SQL préparée (non appliquée)', () => {
  it('existe dans un dossier de migration dédié', () => {
    expect(existsSync(MIGRATION_PATH)).toBe(true);
  });

  const sql = existsSync(MIGRATION_PATH)
    ? readFileSync(MIGRATION_PATH, 'utf8')
    : '';

  it('crée les types, tables, colonnes et index attendus', () => {
    expect(sql).toContain(
      `CREATE TYPE "TagDimension" AS ENUM ('NATURE', 'SIGNAL_STRENGTH', 'ORIENTATION', 'EFFECT_TYPE', 'THEME', 'ATTACHMENT', 'TEMPORALITY', 'REVIEW_STATUS')`,
    );
    expect(sql).toContain('CREATE TABLE "ProjectTagDefinition"');
    expect(sql).toContain('CREATE TABLE "InformationTag"');
    expect(sql).toContain('ADD COLUMN     "char_end" INTEGER');
    expect(sql).toContain('ADD COLUMN     "paragraph_index" INTEGER');
    expect(sql).toContain(
      'CREATE UNIQUE INDEX "InformationTag_evidence_id_dimension_tag_value_target_id_key"',
    );
    expect(sql).toContain(
      'FOREIGN KEY ("project_id", "evidence_id") REFERENCES "Evidence"("project_id", "id")',
    );
    expect(sql).toContain(
      'FOREIGN KEY ("project_id", "definition_id", "dimension") REFERENCES "ProjectTagDefinition"("project_id", "id", "dimension")',
    );
  });

  it('ajoute les contraintes métier que Prisma ne génère pas', () => {
    for (const constraint of [
      'InformationTag_confidence_range',
      'InformationTag_attachment_target',
      'InformationTag_llm_cannot_validate',
      'Evidence_offsets_coherent',
      'Evidence_page_number_positive',
      'ProjectTagDefinition_normalized_value_not_blank',
    ]) {
      expect(sql).toContain(constraint);
    }
  });

  it('ne contient aucune opération destructive sur les données existantes', () => {
    expect(sql).not.toMatch(/\bDROP\s+TABLE\b/i);
    expect(sql).not.toMatch(/\bTRUNCATE\b/i);
    expect(sql).not.toMatch(/ALTER\s+TABLE\s+"Evidence"\s+DROP/i);
    expect(sql).not.toMatch(/DELETE\s+FROM/i);
  });
});
