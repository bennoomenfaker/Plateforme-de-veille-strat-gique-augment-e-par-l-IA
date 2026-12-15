/**
 * Rapport de contrôle en lecture seule des références de stockage.
 *
 * Usage (depuis backend/) :
 *   npx dotenv -e .env.dev -- npx ts-node scripts/audit-storage-references.ts
 *
 * Aucun fichier ni aucune ligne n'est modifié ou supprimé. Le JSON produit ne
 * contient ni chemin interne, ni clé objet, ni bucket.
 */
import { Logger } from '@nestjs/common';
import { PrismaClient } from '../generated/prisma';
import { StorageConfig } from '../src/storage/storage.config';
import { LocalStorageService } from '../src/storage/local-storage.service';
import { MinioStorageService } from '../src/storage/minio-storage.service';
import { StorageReferenceAuditService } from '../src/storage/storage-reference-audit.service';
import { OrgAccessService } from '../src/common/org-access.service';
import { StorageService } from '../src/storage/storage.service';

async function main() {
  // Sortie stdout réservée au JSON du rapport.
  Logger.overrideLogger(false);
  const projectArg = process.argv.find((arg) => arg.startsWith('--project='));
  const projectId = projectArg ? projectArg.slice('--project='.length) : undefined;

  const prisma = new PrismaClient();
  const config = new StorageConfig(process.env);
  const storage: StorageService =
    config.provider === 'minio'
      ? new MinioStorageService(config)
      : new LocalStorageService(config);
  const audit = new StorageReferenceAuditService(
    prisma as any,
    storage,
    new OrgAccessService(prisma as any),
  );

  try {
    const report = await audit.audit(projectId ? { projectId } : {});
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
