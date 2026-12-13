import { PrismaService } from '../src/prisma/prisma.service';
import { QualificationService } from '../src/qualification/qualification.service';

async function main() {
  const projectId = process.argv[2];
  const itemId = process.argv[3];
  if (!projectId || !itemId) {
    throw new Error('usage: probe-qualification <projectId> <processedItemId>');
  }
  const prisma = new PrismaService();
  await prisma.$connect();
  const service = new QualificationService(prisma);
  try {
    const item = await prisma.processedItem.findFirst({
      where: { id: itemId, project_id: projectId },
      select: {
        id: true,
        title: true,
        processing_status: true,
        char_count: true,
        content_excerpt: true,
      },
    });
    const before = await prisma.documentQualification.count({
      where: { project_id: projectId },
    });
    console.log('ITEM', JSON.stringify(item, null, 2));
    const out = await service.qualifyDocument(projectId, itemId, 'MANUAL');
    const after = await prisma.documentQualification.count({
      where: { project_id: projectId },
    });
    console.log(
      'RESULT',
      JSON.stringify(
        {
          before,
          after,
          created: out.created,
          qualificationId: out.qualificationId,
          decision: out.result.decision,
          geoDecision: out.result.geoDecision,
          reasons: out.result.reasons.map((r) => r.code),
        },
        null,
        2,
      ),
    );
  } catch (error: any) {
    console.error('FAIL', error?.stack || error);
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

main();
