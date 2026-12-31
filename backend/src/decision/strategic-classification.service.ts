import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma';
import { LlmProviderService } from '../ai-enrichment/llm-provider.service';
import { PrismaService } from '../prisma/prisma.service';

export const PESTEL = ['POLITICAL', 'ECONOMIC', 'SOCIAL', 'TECHNOLOGICAL', 'ENVIRONMENTAL', 'LEGAL'] as const;
export const PORTER = ['RIVALRY', 'ENTRANTS', 'SUBSTITUTES', 'SUPPLIERS', 'BUYERS'] as const;
export const SWOT = ['STRENGTH', 'WEAKNESS', 'OPPORTUNITY', 'THREAT'] as const;
const valid = (values: readonly string[], candidate: unknown): candidate is string => typeof candidate === 'string' && values.includes(candidate);

@Injectable()
export class StrategicClassificationService {
  constructor(private readonly prisma: PrismaService, private readonly llm: LlmProviderService) {}

  async getMap(projectId: string) {
    const rows = await this.prisma.strategicClassification.findMany({ where: { project_id: projectId }, orderBy: { updated_at: 'desc' } });
    const ids = rows.map((row) => row.object_id);
    const [signals, risks, insights] = await Promise.all([
      this.prisma.weakSignal.findMany({ where: { project_id: projectId, id: { in: ids } }, select: { id: true, entity_name: true, explanation: true } }),
      this.prisma.risk.findMany({ where: { project_id: projectId, id: { in: ids } }, select: { id: true, title: true, description: true } }),
      this.prisma.insight.findMany({ where: { project_id: projectId, id: { in: ids } }, select: { id: true, title: true, description: true } }),
    ]);
    const objects = new Map<string, { title: string; description: string | null }>();
    for (const row of signals) objects.set(row.id, { title: row.entity_name, description: row.explanation });
    for (const row of risks) objects.set(row.id, { title: row.title, description: row.description });
    for (const row of insights) objects.set(row.id, { title: row.title, description: row.description });
    const enrich = rows.map((row) => ({ ...row, object: objects.get(row.object_id) ?? null }));
    const bucket = (key: 'pestel' | 'porter' | 'swot', categories: readonly string[]) => Object.fromEntries(categories.map((category) => [category, enrich.filter((row) => row[key].includes(category))]));
    return { pestel: bucket('pestel', PESTEL), porter: bucket('porter', PORTER), swot: bucket('swot', SWOT), total: rows.length };
  }

  async classifyProject(projectId: string, userId: string) {
    const [signals, risks, insights] = await Promise.all([
      this.prisma.weakSignal.findMany({ where: { project_id: projectId, stale_since: null }, take: 20, orderBy: { score: 'desc' }, select: { id: true, entity_name: true, explanation: true } }),
      this.prisma.risk.findMany({ where: { project_id: projectId }, take: 20, orderBy: { updated_at: 'desc' }, select: { id: true, title: true, description: true } }),
      this.prisma.insight.findMany({ where: { project_id: projectId }, take: 20, orderBy: { updated_at: 'desc' }, select: { id: true, title: true, description: true } }),
    ]);
    const objects = [
      ...signals.map((row) => ({ objectType: 'WEAK_SIGNAL', id: row.id, title: row.entity_name, description: row.explanation ?? '' })),
      ...risks.map((row) => ({ objectType: 'RISK', id: row.id, title: row.title, description: row.description })),
      ...insights.map((row) => ({ objectType: 'INSIGHT', id: row.id, title: row.title, description: row.description })),
    ];
    if (!objects.length) return { classified: 0, message: 'Aucun signal, risque ou insight à classer.' };
    const prompt = `Classe chaque objet dans zéro ou plusieurs catégories pertinentes. PESTEL=${PESTEL.join(',')}; Porter=${PORTER.join(',')}; SWOT=${SWOT.join(',')}. N'invente pas d'information; laisse une liste vide si le rattachement est faible. JSON strict sous la forme {"items":[{"id":"","pestel":[],"porter":[],"swot":[],"confidence":0.0,"rationale":""}]}\nObjets: ${JSON.stringify(objects)}`;
    const result = this.llm.parseJsonResponse(await this.llm.generate(prompt));
    const proposed = Array.isArray(result?.items) ? result.items : [];
    const byId = new Map(objects.map((item) => [item.id, item]));
    let classified = 0;
    for (const item of proposed) {
      const object = byId.get(String(item.id));
      if (!object) continue;
      const confidence = Number(item.confidence);
      if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) continue;
      const arrays = {
        pestel: Array.isArray(item.pestel) ? item.pestel.filter((value: unknown) => valid(PESTEL, value)) : [],
        porter: Array.isArray(item.porter) ? item.porter.filter((value: unknown) => valid(PORTER, value)) : [],
        swot: Array.isArray(item.swot) ? item.swot.filter((value: unknown) => valid(SWOT, value)) : [],
      };
      await this.prisma.strategicClassification.upsert({
        where: { project_id_object_type_object_id: { project_id: projectId, object_type: object.objectType, object_id: object.id } },
        create: { project_id: projectId, object_type: object.objectType, object_id: object.id, ...arrays, confidence, rationale: String(item.rationale ?? '').slice(0, 3000), classified_by: userId },
        update: { ...arrays, confidence, rationale: String(item.rationale ?? '').slice(0, 3000), classified_by: userId },
      });
      classified++;
    }
    return { classified, candidates: objects.length, note: 'Classements LLM proposés; validez les catégories dans la cartographie.' };
  }
}
