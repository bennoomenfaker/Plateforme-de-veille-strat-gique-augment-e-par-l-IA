import { Injectable, NotFoundException, BadRequestException, ForbiddenException, Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { OrgAccessService } from '../common/org-access.service';
import { redactSecretsDeep } from '../common/redact';
import {
  SECRET_ENVELOPE_KEY,
  assertSecretsCipherForWrite,
  encryptApiSecret,
  resolveSecretsCipher,
  stripPlaintextSecrets,
} from '../common/source-secrets';
import { SecretsError } from '../common/secrets-cipher';
import { randomUUID } from 'crypto';

// ─── Helper validation URL ────────────────────────────────────────────────────
function isValidUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

function validateSourcePayload(data: any) {
  const type = (data.source_type || 'RSS').toUpperCase();
  const metadata = data.metadata || {};

  if (type === 'DOCUMENT' || type === 'UPLOAD') {
    if (!data.source_label?.trim()) {
      throw new BadRequestException(
        'Le libellé est obligatoire pour une source document',
      );
    }
    return { type, metadata, url: data.source_url?.trim() || null };
  }

  if (type === 'API') {
    if (!data.source_url?.trim()) {
      throw new BadRequestException("L'URL de l'endpoint API est obligatoire");
    }
    if (!isValidUrl(data.source_url.trim())) {
      throw new BadRequestException('URL API invalide');
    }
    return {
      type,
      url: data.source_url.trim(),
      metadata: {
        api_key: data.api_key || metadata.api_key || null,
        api_method: data.api_method || metadata.api_method || 'GET',
        api_headers: data.api_headers || metadata.api_headers || null,
        // CH-1A P1 : la pagination configurée en UI avancée doit être conservée.
        ...(metadata.api_pagination ? { api_pagination: metadata.api_pagination } : {}),
      },
    };
  }

  if (!data.source_url?.trim()) {
    throw new BadRequestException(
      "L'URL est obligatoire pour ce type de source",
    );
  }
  if (!isValidUrl(data.source_url.trim())) {
    throw new BadRequestException(
      "L'URL doit être valide et commencer par http:// ou https://",
    );
  }
  return {
    type,
    url: data.source_url.trim(),
    // CH-1A P1 : `renderingMode` (AUTO|HTTP_ONLY|BROWSER) est conservé tel quel ;
    // le routeur le normalise défensivement à la collecte.
    metadata: metadata || {},
  };
}

@Injectable()
export class CollectionPlansService {
  constructor(
    private prisma: PrismaService,
    private orgAccess: OrgAccessService,
    // Non injectable par Nest : @Optional() laisse la valeur par défaut.
    @Optional()
    private readonly secretsCipherFactory: () => ReturnType<
      typeof resolveSecretsCipher
    > = resolveSecretsCipher,
  ) {}

  /**
   * Chiffre un secret API si le chiffrement est configuré.
   * Hors production, sans clé (`VEILLE_SECRETS_MASTER_KEY`), le comportement
   * historique (clair) est conservé pour ne pas bloquer le développement.
   * En production, l'écriture est refusée si le chiffreur est indisponible
   * (fail-closed) : aucun nouveau secret n'est stocké en clair.
   */
  private encryptSourceSecret(
    sourceId: string,
    payload: { apiKey?: string; apiHeaders?: Record<string, string> },
    metadata: Record<string, any>,
  ): Record<string, any> {
    let cipher: ReturnType<typeof resolveSecretsCipher>;
    try {
      cipher = assertSecretsCipherForWrite(this.secretsCipherFactory());
    } catch {
      throw new BadRequestException(
        'Chiffrement des secrets API non configuré : enregistrement du secret refusé. Contactez un administrateur.',
      );
    }
    if (!cipher) {
      return {
        ...metadata,
        ...(payload.apiKey ? { api_key: payload.apiKey } : {}),
        ...(payload.apiHeaders ? { api_headers: payload.apiHeaders } : {}),
      };
    }
    try {
      const envelope = encryptApiSecret(cipher, sourceId, payload);
      return { ...stripPlaintextSecrets(metadata), [SECRET_ENVELOPE_KEY]: envelope };
    } catch (error) {
      if (error instanceof SecretsError) {
        throw new BadRequestException('Secret API invalide ou trop volumineux');
      }
      throw error;
    }
  }

  // ── Vérification accès hypothèse ─────────────────────────────────────────
  private async loadHypothesisContext(hypothesisId: string) {
    const hypothesis = await this.prisma.projectHypothesis.findUnique({
      where: { id: hypothesisId },
      include: {
        hypothesis_perimeters: { include: { perimeter: true } },
        axis: {
          include: {
            objective: {
              include: {
                project: {
                  include: {
                    perimeters: true,
                    organisation: { include: { members: true } },
                  },
                },
              },
            },
          },
        },
      },
    });
    if (!hypothesis) throw new NotFoundException('Hypothèse introuvable');
    return { hypothesis, project: hypothesis.axis.objective.project };
  }

  private async checkHypothesisAccess(
    hypothesisId: string,
    userId: string,
    write = false,
  ) {
    const { hypothesis, project } =
      await this.loadHypothesisContext(hypothesisId);
    if (write) {
      await this.orgAccess.assertProjectWrite(project.id, userId);
    } else {
      await this.orgAccess.assertProjectRead(project.id, userId);
    }
    return { hypothesis, project };
  }

  // ── Helper : comparaison date sans heure ──────────────────────────────────
  private toDateOnly(date: Date): Date {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate());
  }

  // ════════════════════════════════════════════════════════════════════════════
  // COLLECTION PLANS — CRUD
  // ════════════════════════════════════════════════════════════════════════════

  async createCollectionPlan(hypothesisId: string, userId: string, data: any) {
    const { project } = await this.checkHypothesisAccess(
      hypothesisId,
      userId,
      true,
    );

    if (!data.question)
      throw new BadRequestException('La question est obligatoire');
    if (!data.frequency)
      throw new BadRequestException('La fréquence est obligatoire');

    const startDate = data.collection_start_date
      ? new Date(data.collection_start_date)
      : new Date();
    const endDate = data.collection_end_date
      ? new Date(data.collection_end_date)
      : null;

    // Validation : fin >= début
    if (endDate && endDate < startDate) {
      throw new BadRequestException(
        'La date de fin de collecte ne peut pas être antérieure au début.',
      );
    }

    // Validation : fin <= fin projet
    if (endDate && project.end_date && endDate > new Date(project.end_date)) {
      throw new BadRequestException(
        'La date de fin de collecte doit être inférieure ou égale à celle du projet.',
      );
    }

    // Validation : début >= début projet
    const startDateOnly = this.toDateOnly(startDate);
    const projectStartOnly = this.toDateOnly(new Date(project.start_date));
    if (startDateOnly < projectStartOnly) {
      throw new BadRequestException(
        'La date de début de collecte doit être supérieure ou égale à celle du projet.',
      );
    }

    const sourcePayloads = data.sources ?? [];
    const keywordPayloads = data.keywords ?? [];
    if (!Array.isArray(sourcePayloads) || !Array.isArray(keywordPayloads)) {
      throw new BadRequestException(
        'Les sources et mots-clés doivent être transmis sous forme de listes.',
      );
    }

    // Valider tout le contenu avant une écriture unique : un plan ne doit pas
    // rester partiellement créé si une source ou un mot-clé est invalide.
    const nestedSources = sourcePayloads.map((source: any) => {
      if (!source || typeof source !== 'object' || Array.isArray(source)) {
        throw new BadRequestException('Format de source invalide');
      }
      const validated = validateSourcePayload(source);
      return {
        source_type: validated.type,
        source_label:
          source.source_label?.trim() || validated.url || 'Document',
        source_url: validated.url,
        frequency: source.frequency || 'DAILY',
        metadata: validated.metadata,
      };
    });
    const nestedKeywords = keywordPayloads.map((keyword: any) => {
      if (
        !keyword ||
        typeof keyword !== 'object' ||
        Array.isArray(keyword) ||
        typeof keyword.keyword !== 'string' ||
        keyword.keyword.trim() === ''
      ) {
        throw new BadRequestException('Le mot-clé est obligatoire');
      }
      return {
        keyword: keyword.keyword.trim(),
        keyword_type: keyword.keyword_type || 'PRINCIPAL',
      };
    });

    const plan = await this.prisma.collectionPlan.create({
      data: {
        question: data.question,
        frequency: data.frequency,
        collection_start_date: startDate,
        collection_end_date: endDate,
        hypothesis_id: hypothesisId,
        next_run_at: new Date(),
        sources: { create: nestedSources },
        keywords: { create: nestedKeywords },
      },
      include: { sources: true, keywords: true },
    });

    await this.logActivity(
      userId,
      'CREATE_COLLECTION_PLAN',
      'collection_plan',
      plan.id,
    );
    return redactSecretsDeep(plan);
  }

  async getCollectionPlans(hypothesisId: string, userId: string) {
    await this.checkHypothesisAccess(hypothesisId, userId);
    const plans = await this.prisma.collectionPlan.findMany({
      where: { hypothesis_id: hypothesisId },
      include: { sources: true, keywords: true },
      orderBy: { created_at: 'asc' },
    });
    // `metadata.api_key` / `api_headers` ne doivent jamais atteindre le client.
    return redactSecretsDeep(plans);
  }

  async getPlanById(planId: string, userId: string) {
    const plan = await this.prisma.collectionPlan.findUnique({
      where: { id: planId },
      include: { sources: true, keywords: true, hypothesis: true },
    });
    if (!plan) throw new NotFoundException('Plan introuvable');
    await this.checkHypothesisAccess(plan.hypothesis_id, userId);
    return redactSecretsDeep(plan);
  }

  async updateCollectionPlan(planId: string, userId: string, data: any) {
    const plan = await this.prisma.collectionPlan.findUnique({
      where: { id: planId },
      include: {
        hypothesis: {
          include: {
            axis: {
              include: {
                objective: { include: { project: true } },
              },
            },
          },
        },
      },
    });

    if (!plan) throw new NotFoundException('Plan de collecte introuvable');
    await this.checkHypothesisAccess(plan.hypothesis_id, userId, true);

    const project = plan.hypothesis.axis.objective.project;
    const newStartDate = data.collection_start_date
      ? new Date(data.collection_start_date)
      : plan.collection_start_date;
    const newEndDate = data.collection_end_date
      ? new Date(data.collection_end_date)
      : plan.collection_end_date;

    // Validation : fin >= début
    if (
      newEndDate &&
      newStartDate &&
      new Date(newEndDate) < new Date(newStartDate)
    ) {
      throw new BadRequestException(
        'La date de fin de collecte ne peut pas être antérieure au début.',
      );
    }

    // Validation : fin <= fin projet
    if (
      newEndDate &&
      project.end_date &&
      new Date(newEndDate) > new Date(project.end_date)
    ) {
      throw new BadRequestException(
        'La date de fin de collecte dépasse la fin du projet.',
      );
    }

    const updated = await this.prisma.collectionPlan.update({
      where: { id: planId },
      data: {
        question: data.question,
        frequency: data.frequency,
        collection_start_date: data.collection_start_date
          ? new Date(data.collection_start_date)
          : undefined,
        collection_end_date: data.collection_end_date
          ? new Date(data.collection_end_date)
          : undefined,
        next_run_at: data.frequency ? new Date() : undefined,
      },
    });

    await this.logActivity(
      userId,
      'UPDATE_COLLECTION_PLAN',
      'collection_plan',
      planId,
    );
    return updated;
  }

  async deleteCollectionPlan(planId: string, userId: string) {
    const plan = await this.prisma.collectionPlan.findUnique({
      where: { id: planId },
    });
    if (!plan) throw new NotFoundException('Plan de collecte introuvable');
    await this.checkHypothesisAccess(plan.hypothesis_id, userId, true);
    await this.prisma.collectionPlan.delete({ where: { id: planId } });
    return { message: 'Plan de collecte supprimé' };
  }

  async reorderPlans(hypothesisId: string, userId: string, orderedIds: string[]) {
    await this.checkHypothesisAccess(hypothesisId, userId, true);
    // Ne réordonner que les plans appartenant réellement à cette hypothèse.
    const owned = await this.prisma.collectionPlan.findMany({
      where: { id: { in: orderedIds }, hypothesis_id: hypothesisId },
      select: { id: true },
    });
    const allowed = new Set(owned.map((p) => p.id));
    await this.prisma.$transaction(async (tx) => {
      for (let i = 0; i < orderedIds.length; i++) {
        if (!allowed.has(orderedIds[i])) continue;
        await tx.collectionPlan.update({
          where: { id: orderedIds[i] },
          data: { priority: i + 1 },
        });
      }
    });
    return { message: 'Ordre des plans mis à jour' };
  }

  // ════════════════════════════════════════════════════════════════════════════
  // SOURCES
  // ════════════════════════════════════════════════════════════════════════════

  async addSource(planId: string, userId: string, data: any) {
    const plan = await this.prisma.collectionPlan.findUnique({
      where: { id: planId },
    });
    if (!plan) throw new NotFoundException('Plan introuvable');
    await this.checkHypothesisAccess(plan.hypothesis_id, userId, true);

    const validated = validateSourcePayload(data);
    const sourceId = randomUUID();
    let metadata = validated.metadata as Record<string, any>;
    if (validated.type === 'API') {
      const apiKey =
        typeof metadata.api_key === 'string' && metadata.api_key.trim()
          ? metadata.api_key.trim()
          : undefined;
      const apiHeaders =
        metadata.api_headers &&
        typeof metadata.api_headers === 'object' &&
        !Array.isArray(metadata.api_headers)
          ? (metadata.api_headers as Record<string, string>)
          : undefined;
      if (apiKey || apiHeaders) {
        metadata = this.encryptSourceSecret(
          sourceId,
          { apiKey, apiHeaders },
          metadata,
        );
      }
    }

    const created = await this.prisma.collectionPlanSource.create({
      data: {
        id: sourceId,
        source_type: validated.type,
        source_label: data.source_label?.trim() || validated.url || 'Document',
        source_url: validated.url,
        frequency: data.frequency || 'DAILY',
        metadata,
        collection_plan_id: planId,
      },
    });

    // P0-B : `metadata.api_key` / `api_headers` restent stockés pour le
    // connecteur, mais ne sont jamais renvoyés au client.
    return redactSecretsDeep(created);
  }

  async updateSource(
    planId: string,
    sourceId: string,
    userId: string,
    data: any,
  ) {
    // Vérifier accès au plan
    const plan = await this.prisma.collectionPlan.findUnique({
      where: { id: planId },
    });
    if (!plan) throw new NotFoundException('Plan introuvable');
    await this.checkHypothesisAccess(plan.hypothesis_id, userId, true);

    // Vérifier que la source existe et appartient au plan
    const source = await this.prisma.collectionPlanSource.findUnique({
      where: { id: sourceId },
    });
    if (!source) throw new NotFoundException('Source introuvable');
    if (source.collection_plan_id !== planId) {
      throw new ForbiddenException(
        "Cette source n'appartient pas à ce plan de collecte",
      );
    }

    const merged = {
      ...source,
      ...data,
      source_type: data.source_type ?? source.source_type,
    };
    const validated = validateSourcePayload(merged);
    let metadata = validated.metadata as Record<string, any>;
    if (validated.type === 'API') {
      const existing = (source.metadata as Record<string, any>) || {};
      const apiKey =
        typeof metadata.api_key === 'string' && metadata.api_key.trim()
          ? metadata.api_key.trim()
          : undefined;
      const apiHeaders =
        metadata.api_headers &&
        typeof metadata.api_headers === 'object' &&
        !Array.isArray(metadata.api_headers)
          ? (metadata.api_headers as Record<string, string>)
          : undefined;
      if (apiKey || apiHeaders) {
        metadata = this.encryptSourceSecret(
          sourceId,
          { apiKey, apiHeaders },
          metadata,
        );
      } else if (existing[SECRET_ENVELOPE_KEY]) {
        metadata = {
          ...stripPlaintextSecrets(metadata),
          [SECRET_ENVELOPE_KEY]: existing[SECRET_ENVELOPE_KEY],
        };
      }
    }

    const updated = await this.prisma.collectionPlanSource.update({
      where: { id: sourceId },
      data: {
        source_type: validated.type,
        source_label: data.source_label ?? source.source_label,
        source_url: validated.url,
        frequency: data.frequency ?? source.frequency,
        metadata,
      },
    });

    await this.logActivity(
      userId,
      'UPDATE_SOURCE',
      'collection_plan_source',
      sourceId,
    );

    // P0-B : ne jamais exposer les secrets stockés dans `metadata`.
    return redactSecretsDeep(updated);
  }

  /**
   * Remplace le secret API d'une source existante sans exposer l'ancien.
   * Seuls les utilisateurs avec droit d'écriture sur le projet peuvent
   * l'appeler ; la réponse ne contient que `has_api_key`.
   */
  async replaceSourceSecret(
    planId: string,
    sourceId: string,
    userId: string,
    data: any,
  ) {
    const plan = await this.prisma.collectionPlan.findUnique({
      where: { id: planId },
    });
    if (!plan) throw new NotFoundException('Plan introuvable');
    await this.checkHypothesisAccess(plan.hypothesis_id, userId, true);

    const source = await this.prisma.collectionPlanSource.findUnique({
      where: { id: sourceId },
    });
    if (!source) throw new NotFoundException('Source introuvable');
    if (source.collection_plan_id !== planId) {
      throw new ForbiddenException(
        "Cette source n'appartient pas à ce plan de collecte",
      );
    }
    if (source.source_type?.toUpperCase() !== 'API') {
      throw new BadRequestException(
        'Seules les sources API peuvent recevoir un secret',
      );
    }

    const newSecret =
      typeof data?.new_secret === 'string' ? data.new_secret.trim() : '';
    const apiHeaders =
      data?.api_headers &&
      typeof data.api_headers === 'object' &&
      !Array.isArray(data.api_headers)
        ? (data.api_headers as Record<string, string>)
        : undefined;
    if (!newSecret && !apiHeaders) {
      throw new BadRequestException(
        'Le nouveau secret est obligatoire pour remplacer le secret actuel',
      );
    }

    const current = (source.metadata as Record<string, any>) || {};
    const metadata = this.encryptSourceSecret(
      sourceId,
      { apiKey: newSecret || undefined, apiHeaders },
      current,
    );

    const updated = await this.prisma.collectionPlanSource.update({
      where: { id: sourceId },
      data: { metadata },
    });

    await this.logActivity(
      userId,
      'REPLACE_SOURCE_SECRET',
      'collection_plan_source',
      sourceId,
    );

    return redactSecretsDeep(updated);
  }

  async removeSource(sourceId: string, userId: string) {
    const source = await this.prisma.collectionPlanSource.findUnique({
      where: { id: sourceId },
    });
    if (!source) throw new NotFoundException('Source introuvable');

    // Vérifier accès via le plan
    const plan = await this.prisma.collectionPlan.findUnique({
      where: { id: source.collection_plan_id },
    });
    if (plan) {
      await this.checkHypothesisAccess(plan.hypothesis_id, userId, true);
    }

    await this.prisma.collectionPlanSource.delete({ where: { id: sourceId } });
    return { message: 'Source supprimée' };
  }

  // ════════════════════════════════════════════════════════════════════════════
  // KEYWORDS
  // ════════════════════════════════════════════════════════════════════════════

  async addKeyword(planId: string, userId: string, data: any) {
    const plan = await this.prisma.collectionPlan.findUnique({
      where: { id: planId },
    });
    if (!plan) throw new NotFoundException('Plan introuvable');
    await this.checkHypothesisAccess(plan.hypothesis_id, userId, true);

    if (!data.keyword || data.keyword.trim() === '') {
      throw new BadRequestException('Le mot-clé est obligatoire');
    }

    return this.prisma.collectionPlanKeyword.create({
      data: {
        keyword: data.keyword.trim(),
        keyword_type: data.keyword_type || 'PRINCIPAL',
        collection_plan_id: planId,
      },
    });
  }

  async removeKeyword(keywordId: string, userId: string) {
    const keyword = await this.prisma.collectionPlanKeyword.findUnique({
      where: { id: keywordId },
    });
    if (!keyword) throw new NotFoundException('Mot-clé introuvable');

    // Vérifier accès via le plan
    const plan = await this.prisma.collectionPlan.findUnique({
      where: { id: keyword.collection_plan_id },
    });
    if (plan) {
      await this.checkHypothesisAccess(plan.hypothesis_id, userId, true);
    }

    await this.prisma.collectionPlanKeyword.delete({
      where: { id: keywordId },
    });
    return { message: 'Mot-clé supprimé' };
  }

  // ─── Logger ───────────────────────────────────────────────────────────────
  private async logActivity(
    userId: string,
    action: string,
    entityType: string,
    entityId: string,
  ) {
    try {
      await this.prisma.userActivityLog.create({
        data: { user_id: userId, action, entityType, entityId },
      });
    } catch {}
  }
}
