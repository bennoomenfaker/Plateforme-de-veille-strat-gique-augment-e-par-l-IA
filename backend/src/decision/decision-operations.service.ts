import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Prisma } from '../../generated/prisma';
import { LlmProviderService } from '../ai-enrichment/llm-provider.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';

export interface DecisionScenario { name: 'OPTIMISTIC' | 'CENTRAL' | 'PESSIMISTIC'; probability: number; value: number }
export interface DecisionOptionInput { name: string; scenarios: DecisionScenario[] }

export function evaluateDecisionOptions(options: DecisionOptionInput[]) {
  if (options.length < 2) throw new BadRequestException('Ajoutez au moins deux options à comparer.');
  const evaluated = options.map((option) => {
    if (!option.name?.trim()) throw new BadRequestException('Chaque option doit avoir un nom.');
    if (option.scenarios.length !== 3) throw new BadRequestException('Chaque option doit contenir les scénarios optimiste, central et pessimiste.');
    const names = new Set(option.scenarios.map((scenario) => scenario.name));
    if (names.size !== 3 || !['OPTIMISTIC', 'CENTRAL', 'PESSIMISTIC'].every((name) => names.has(name as DecisionScenario['name']))) throw new BadRequestException('Scénarios attendus : optimiste, central et pessimiste.');
    if (option.scenarios.some((scenario) => !Number.isFinite(scenario.value) || !Number.isFinite(scenario.probability) || scenario.probability < 0 || scenario.probability > 1)) throw new BadRequestException('Valeurs et probabilités de scénario invalides.');
    const probabilityTotal = option.scenarios.reduce((sum, scenario) => sum + scenario.probability, 0);
    if (Math.abs(probabilityTotal - 1) > 0.001) throw new BadRequestException('Les probabilités des trois scénarios doivent totaliser 100 %.');
    return { name: option.name.trim(), scenarios: option.scenarios, expectedValue: option.scenarios.reduce((sum, scenario) => sum + scenario.probability * scenario.value, 0) };
  });
  evaluated.sort((a, b) => b.expectedValue - a.expectedValue);
  return { options: evaluated, selectedOption: evaluated[0].name };
}

export type StopMetric = 'OVERDUE_ACTIONS' | 'BLOCKED_ACTIONS' | 'COMPLETION_RATIO';
export interface StopCriterion { metric: StopMetric; operator: 'ABOVE' | 'BELOW'; threshold: number }

@Injectable()
export class DecisionOperationsService {
  constructor(private readonly prisma: PrismaService, private readonly llm: LlmProviderService, private readonly notifications: NotificationsService) {}

  async getDecisionTree(projectId: string, recommendationId: string) {
    const recommendation = await this.prisma.recommendation.findFirst({ where: { id: recommendationId, project_id: projectId }, select: { id: true } });
    if (!recommendation) throw new NotFoundException('Recommandation introuvable dans ce projet.');
    return this.prisma.decisionTree.findUnique({ where: { recommendation_id: recommendationId } });
  }

  async saveDecisionTree(projectId: string, recommendationId: string, userId: string, options: DecisionOptionInput[]) {
    const recommendation = await this.prisma.recommendation.findFirst({ where: { id: recommendationId, project_id: projectId }, select: { id: true } });
    if (!recommendation) throw new NotFoundException('Recommandation introuvable dans ce projet.');
    const evaluated = evaluateDecisionOptions(options);
    return this.prisma.decisionTree.upsert({
      where: { recommendation_id: recommendationId },
      create: { project_id: projectId, recommendation_id: recommendationId, options: evaluated.options as unknown as Prisma.InputJsonValue, selected_option: evaluated.selectedOption, created_by: userId },
      update: { options: evaluated.options as unknown as Prisma.InputJsonValue, selected_option: evaluated.selectedOption },
    });
  }

  async getPreMortem(projectId: string, planId: string) {
    await this.assertPlan(projectId, planId);
    return this.prisma.preMortem.findUnique({ where: { action_plan_id: planId } });
  }

  async generateFailureModes(projectId: string, planId: string) {
    const plan = await this.prisma.actionPlan.findFirst({ where: { id: planId, project_id: projectId }, include: { items: true } });
    if (!plan) throw new NotFoundException('Plan d’action introuvable.');
    const prompt = `Réalise un pré-mortem prudent de ce plan d’action. Donne 3 à 6 modes de défaillance, chacun avec description, probabilité 1-5, impact 1-5, mitigation. N’invente pas de faits externes. JSON strict: {"failureModes":[{"description":"","probability":1,"impact":1,"mitigation":""}]}\nPlan: ${plan.title}\nDescription: ${plan.description ?? ''}\nActions: ${plan.items.map((item) => `${item.title} (${item.status})`).join('; ')}`;
    let parsed: any;
    try { parsed = this.llm.parseJsonResponse(await this.llm.generate(prompt)); } catch { throw new BadRequestException('Génération IA indisponible pour le pré-mortem.'); }
    const failureModes = Array.isArray(parsed?.failureModes) ? parsed.failureModes.filter((mode: any) => typeof mode.description === 'string' && mode.description.trim()).slice(0, 8) : [];
    if (!failureModes.length) throw new BadRequestException('La réponse IA ne contient aucun mode de défaillance exploitable.');
    return failureModes;
  }

  async savePreMortem(projectId: string, planId: string, userId: string, input: { failureModes: unknown[]; mitigationPlan: string; stopCriteria: StopCriterion[]; reviewDate: string }) {
    const plan = await this.prisma.actionPlan.findFirst({ where: { id: planId, project_id: projectId }, select: { id: true } });
    if (!plan) throw new NotFoundException('Plan d’action introuvable.');
    if (!Array.isArray(input.failureModes) || !input.failureModes.length) throw new BadRequestException('Ajoutez au moins un mode de défaillance.');
    const allowed = ['OVERDUE_ACTIONS', 'BLOCKED_ACTIONS', 'COMPLETION_RATIO'];
    for (const criterion of input.stopCriteria ?? []) {
      if (!allowed.includes(criterion.metric) || !['ABOVE', 'BELOW'].includes(criterion.operator) || !Number.isFinite(criterion.threshold)) throw new BadRequestException('Critère d’arrêt invalide.');
      if (criterion.metric === 'COMPLETION_RATIO' && (criterion.threshold < 0 || criterion.threshold > 1)) throw new BadRequestException('Le seuil de taux d’achèvement doit être entre 0 et 1.');
    }
    const reviewDate = new Date(input.reviewDate);
    if (!Number.isFinite(reviewDate.getTime())) throw new BadRequestException('Date de revue invalide.');
    return this.prisma.preMortem.upsert({
      where: { action_plan_id: planId },
      create: { project_id: projectId, action_plan_id: planId, failure_modes: input.failureModes as Prisma.InputJsonValue, mitigation_plan: input.mitigationPlan ?? '', stop_criteria: (input.stopCriteria ?? []) as unknown as Prisma.InputJsonValue, review_date: reviewDate, created_by: userId },
      update: { failure_modes: input.failureModes as Prisma.InputJsonValue, mitigation_plan: input.mitigationPlan ?? '', stop_criteria: (input.stopCriteria ?? []) as unknown as Prisma.InputJsonValue, review_date: reviewDate },
    });
  }

  private async assertPlan(projectId: string, planId: string) {
    const plan = await this.prisma.actionPlan.findFirst({ where: { id: planId, project_id: projectId }, select: { id: true } });
    if (!plan) throw new NotFoundException('Plan d’action introuvable.');
  }

  private async metrics(planId: string) {
    const now = new Date();
    const items = await this.prisma.actionItem.findMany({ where: { action_plan_id: planId }, select: { status: true, due_date: true } });
    const completed = items.filter((item) => item.status === 'COMPLETED').length;
    return {
      OVERDUE_ACTIONS: items.filter((item) => item.due_date && item.due_date < now && !['COMPLETED', 'CANCELLED'].includes(item.status)).length,
      BLOCKED_ACTIONS: items.filter((item) => item.status === 'BLOCKED').length,
      COMPLETION_RATIO: items.length ? completed / items.length : 0,
    } satisfies Record<StopMetric, number>;
  }

  async checkPreMortem(projectId: string, planId: string) {
    const preMortem = await this.getPreMortem(projectId, planId);
    if (!preMortem) return { triggered: false, values: {}, reasons: [] };
    const values = await this.metrics(planId);
    const criteria = preMortem.stop_criteria as unknown as StopCriterion[];
    const reasons = criteria.flatMap((criterion) => {
      const value = values[criterion.metric];
      const triggered = criterion.operator === 'ABOVE' ? value > criterion.threshold : value < criterion.threshold;
      return triggered ? [`${criterion.metric} = ${value} ${criterion.operator === 'ABOVE' ? '>' : '<'} ${criterion.threshold}`] : [];
    });
    return { triggered: reasons.length > 0, values, reasons, reviewDue: preMortem.review_date <= new Date() };
  }

  @Cron(CronExpression.EVERY_DAY_AT_9AM)
  async scheduledStopCriterionAlerts() {
    const preMortems = await this.prisma.preMortem.findMany({ where: { stop_criteria: { not: Prisma.JsonNull }, actionPlan: { status: 'ACTIVE' } }, include: { actionPlan: { select: { id: true, title: true, created_by_user_id: true, project: { select: { nom: true, owner_user_id: true } } } } } });
    for (const preMortem of preMortems) {
      const check = await this.checkPreMortem(preMortem.project_id, preMortem.action_plan_id);
      if (!check.triggered && !check.reviewDue) continue;
      if (preMortem.last_alert_at && Date.now() - preMortem.last_alert_at.getTime() < 24 * 60 * 60 * 1000) continue;
      const users = [...new Set([preMortem.created_by, preMortem.actionPlan.created_by_user_id, preMortem.actionPlan.project.owner_user_id].filter((id): id is string => !!id))];
      for (const userId of users) await this.notifications.notifyUser({ userId, projectId: preMortem.project_id, title: check.triggered ? `Critère d’arrêt atteint · ${preMortem.actionPlan.title}` : `Revue du pré-mortem échue · ${preMortem.actionPlan.title}`, body: [...check.reasons, ...(check.reviewDue ? ['Date de revue atteinte.'] : [])].join(' · '), type: 'PREMORTEM', severity: check.triggered ? 'HIGH' : 'MEDIUM' });
      await this.prisma.preMortem.update({ where: { id: preMortem.id }, data: { last_alert_at: new Date() } });
    }
  }
}
