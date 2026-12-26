/**
 * Contrôle F1 CRAAP V1 — logique pure, couche mock et rendu des composants.
 * Exécution : `cd frontend && npm run check:craap-ui`
 * N'ajoute aucune dépendance : utilise Vite (déjà présent) et react-dom/server.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { createServer } from 'vite';

const results = [];
function hasErrorName(error: unknown, name: string): boolean {
  return error instanceof Error && error.name === name;
}

function hasErrorCode(error: unknown, code: string): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === code
  );
}

async function check(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`PASS ${name}`);
  } catch (error) {
    results.push({ name, ok: false, error });
    console.log(`FAIL ${name}: ${error?.message ?? error}`);
  }
}

const server = await createServer({
  server: { middlewareMode: true },
  appType: 'custom',
  logLevel: 'silent',
});

try {
  const utils = await server.ssrLoadModule('/src/utils/craap.ts');
  const mocks = await server.ssrLoadModule('/src/services/craapMocks.ts');
  const mockService = await server.ssrLoadModule('/src/services/craapMockService.ts');
  const service = await server.ssrLoadModule('/src/services/craapService.ts');
  const mapper = await server.ssrLoadModule('/src/services/craapMapper.ts');
  const queryClient = new QueryClient();
  const renderForm = (props) =>
    renderToStaticMarkup(
      React.createElement(
        QueryClientProvider,
        { client: queryClient },
        React.createElement(CraapReviewForm, props),
      ),
    );
  const { default: CraapStateBadge } = await server.ssrLoadModule(
    '/src/components/craap/CraapStateBadge.tsx',
  );
  const { default: CraapEffectiveStateBanner } = await server.ssrLoadModule(
    '/src/components/craap/CraapEffectiveStateBanner.tsx',
  );
  const { default: CraapDimensionCard } = await server.ssrLoadModule(
    '/src/components/craap/CraapDimensionCard.tsx',
  );
  const { default: CraapReviewHistory } = await server.ssrLoadModule(
    '/src/components/craap/CraapReviewHistory.tsx',
  );
  const { default: CraapReviewForm } = await server.ssrLoadModule(
    '/src/components/craap/CraapReviewForm.tsx',
  );
  const states = await server.ssrLoadModule('/src/components/craap/CraapStates.tsx');
  const { default: CraapDocumentPanel } = await server.ssrLoadModule(
    '/src/components/craap/CraapDocumentPanel.tsx',
  );

  const html = (element) => renderToStaticMarkup(element);

  // ---------- Logique A9 (état effectif) ----------
  await check('A9 : NO_REVIEWS sans review', () => {
    const d = utils.deriveEffectiveState([]);
    assert.equal(d.state, 'NO_REVIEWS');
    assert.equal(d.effectiveEvaluationId, null);
    assert.equal(d.latestReview, null);
  });

  await check('A9 : VALIDATED -> évaluation ciblée effective', () => {
    const d = utils.deriveEffectiveState([
      { id: 'r1', craapEvaluationId: 'e1', action: 'VALIDATED', correctedEvaluationId: null, createdAt: '2026-12-18T10:00:00Z', projectId: 'p', processedItemId: 'i', reviewerUserId: 'u', comment: null, idempotencyKey: 'k' },
    ], [{ id: 'e1', origin: 'PROPOSED_RULE' }]);
    assert.equal(d.state, 'VALIDATED');
    assert.equal(d.effectiveEvaluationId, 'e1');
  });

  await check('A9 : REJECTED après VALIDATED -> aucune évaluation effective', () => {
    const d = utils.deriveEffectiveState([
      { id: 'r1', craapEvaluationId: 'e1', action: 'VALIDATED', correctedEvaluationId: null, createdAt: '2026-12-18T10:00:00Z', projectId: 'p', processedItemId: 'i', reviewerUserId: 'u', comment: null, idempotencyKey: 'k' },
      { id: 'r2', craapEvaluationId: 'e1', action: 'REJECTED', correctedEvaluationId: null, createdAt: '2026-12-18T11:00:00Z', projectId: 'p', processedItemId: 'i', reviewerUserId: 'u', comment: 'non', idempotencyKey: 'k2' },
    ]);
    assert.equal(d.state, 'REJECTED');
    assert.equal(d.effectiveEvaluationId, null);
  });

  await check('A9 : CORRECTED -> évaluation corrigée effective', () => {
    const d = utils.deriveEffectiveState([
      { id: 'r1', craapEvaluationId: 'e1', action: 'CORRECTED', correctedEvaluationId: 'e2', createdAt: '2026-12-18T10:00:00Z', projectId: 'p', processedItemId: 'i', reviewerUserId: 'u', comment: 'fix', idempotencyKey: 'k' },
    ], [{ id: 'e1', origin: 'PROPOSED_RULE' }, { id: 'e2', origin: 'HUMAN_CORRECTION' }]);
    assert.equal(d.state, 'CORRECTED');
    assert.equal(d.effectiveEvaluationId, 'e2');
    assert.equal(d.originEvaluationId, 'e1');
    assert.equal(d.correctedEvaluationId, 'e2');
  });

  await check('A9 : égalité created_at -> départage par id', () => {
    const d = utils.deriveEffectiveState([
      { id: 'zzz', craapEvaluationId: 'e1', action: 'REJECTED', correctedEvaluationId: null, createdAt: '2026-12-18T10:00:00Z', projectId: 'p', processedItemId: 'i', reviewerUserId: 'u', comment: 'non', idempotencyKey: 'k' },
      { id: 'aaa', craapEvaluationId: 'e1', action: 'VALIDATED', correctedEvaluationId: null, createdAt: '2026-12-18T10:00:00Z', projectId: 'p', processedItemId: 'i', reviewerUserId: 'u', comment: null, idempotencyKey: 'k2' },
    ]);
    assert.equal(d.reviews[0].id, 'aaa');
    assert.equal(d.reviews[1].id, 'zzz');
    assert.equal(d.latestReview.id, 'zzz');
    assert.equal(d.state, 'REJECTED');
  });

  await check('C2 : chaîne A -> B -> C, C effective', () => {
    const evals = [
      { id: 'e1', origin: 'PROPOSED_RULE' },
      { id: 'e2', origin: 'HUMAN_CORRECTION' },
      { id: 'e3', origin: 'HUMAN_CORRECTION' },
    ];
    const d = utils.deriveEffectiveState([
      { id: 'r1', craapEvaluationId: 'e1', action: 'CORRECTED', correctedEvaluationId: 'e2', createdAt: '2026-12-18T10:00:00Z', projectId: 'p', processedItemId: 'i', reviewerUserId: 'u', comment: 'fix', idempotencyKey: 'k' },
      { id: 'r2', craapEvaluationId: 'e2', action: 'CORRECTED', correctedEvaluationId: 'e3', createdAt: '2026-12-18T11:00:00Z', projectId: 'p', processedItemId: 'i', reviewerUserId: 'u', comment: 'fix2', idempotencyKey: 'k2' },
    ], evals);
    assert.equal(d.effectiveEvaluationId, 'e3');
    assert.equal(d.resolutionIssue, null);
    assert.equal(d.resolutionDetail, null);
  });

  await check('C2 : cycle détecté sans évaluation effective', () => {
    const evals = [
      { id: 'e1', origin: 'HUMAN_CORRECTION' },
      { id: 'e2', origin: 'HUMAN_CORRECTION' },
    ];
    const d = utils.deriveEffectiveState([
      { id: 'r1', craapEvaluationId: 'e1', action: 'CORRECTED', correctedEvaluationId: 'e2', createdAt: '2026-12-18T10:00:00Z', projectId: 'p', processedItemId: 'i', reviewerUserId: 'u', comment: 'fix', idempotencyKey: 'k' },
      { id: 'r2', craapEvaluationId: 'e2', action: 'CORRECTED', correctedEvaluationId: 'e1', createdAt: '2026-12-18T11:00:00Z', projectId: 'p', processedItemId: 'i', reviewerUserId: 'u', comment: 'fix2', idempotencyKey: 'k2' },
    ], evals);
    assert.equal(d.resolutionIssue, 'CYCLE');
    assert.equal(d.effectiveEvaluationId, null);
  });

  await check('C2 : cible absente -> INVALID_REFERENCE/MISSING', () => {
    const d = utils.deriveEffectiveState([
      { id: 'r1', craapEvaluationId: 'e1', action: 'CORRECTED', correctedEvaluationId: 'absent', createdAt: '2026-12-18T10:00:00Z', projectId: 'p', processedItemId: 'i', reviewerUserId: 'u', comment: 'fix', idempotencyKey: 'k' },
    ], [{ id: 'e1', origin: 'PROPOSED_RULE' }]);
    assert.equal(d.resolutionIssue, 'INVALID_REFERENCE');
    assert.equal(d.resolutionDetail, 'MISSING');
  });

  await check('C2 : cible BAD_ORIGIN -> INVALID_REFERENCE/BAD_ORIGIN', () => {
    const d = utils.deriveEffectiveState([
      { id: 'r1', craapEvaluationId: 'e1', action: 'CORRECTED', correctedEvaluationId: 'e2', createdAt: '2026-12-18T10:00:00Z', projectId: 'p', processedItemId: 'i', reviewerUserId: 'u', comment: 'fix', idempotencyKey: 'k' },
    ], [{ id: 'e1', origin: 'PROPOSED_RULE' }, { id: 'e2', origin: 'PROPOSED_RULE' }]);
    assert.equal(d.resolutionIssue, 'INVALID_REFERENCE');
    assert.equal(d.resolutionDetail, 'BAD_ORIGIN');
  });

  await check('C2 : deux arêtes sur le même origin, la dernière est retenue', () => {
    const evals = [
      { id: 'e1', origin: 'PROPOSED_RULE' },
      { id: 'e2', origin: 'HUMAN_CORRECTION' },
      { id: 'e3', origin: 'HUMAN_CORRECTION' },
    ];
    const d = utils.deriveEffectiveState([
      { id: 'r1', craapEvaluationId: 'e1', action: 'CORRECTED', correctedEvaluationId: 'e2', createdAt: '2026-12-18T10:00:00Z', projectId: 'p', processedItemId: 'i', reviewerUserId: 'u', comment: 'fix', idempotencyKey: 'k' },
      { id: 'r2', craapEvaluationId: 'e1', action: 'CORRECTED', correctedEvaluationId: 'e3', createdAt: '2026-12-18T11:00:00Z', projectId: 'p', processedItemId: 'i', reviewerUserId: 'u', comment: 'fix2', idempotencyKey: 'k2' },
    ], evals);
    assert.equal(d.effectiveEvaluationId, 'e3');
    assert.equal(d.supersededEdges.length, 1);
    assert.equal(d.supersededEdges[0].targetId, 'e2');
  });

  await check('A9 : évaluation remplacée refusée, évaluation courante autorisée', () => {
    const doc4Evals = mocks.CRAAP_MOCK_EVALUATIONS.filter(
      (e) => e.processedItemId === 'mock-item-0004',
    );
    const doc4Reviews = mocks.CRAAP_MOCK_REVIEWS.filter(
      (r) => r.processedItemId === 'mock-item-0004',
    );
    assert.equal(
      utils.findReplacement('mock-eval-0401', doc4Reviews, doc4Evals),
      'mock-eval-0402',
    );
    assert.ok(utils.reviewBlockedReason('mock-eval-0401', doc4Reviews, doc4Evals));
    assert.equal(
      utils.reviewBlockedReason('mock-eval-0402', doc4Reviews, doc4Evals),
      null,
    );
  });

  await check('A9 : pas de remplacement sur simple supposition (origine non HUMAN_CORRECTION)', () => {
    const evals = [
      { id: 'e1', origin: 'PROPOSED_RULE' },
      { id: 'e2', origin: 'PROPOSED_RULE' },
    ];
    const reviews = [
      { id: 'r1', craapEvaluationId: 'e1', action: 'CORRECTED', correctedEvaluationId: 'e2', createdAt: '2026-12-18T10:00:00Z' },
    ];
    assert.equal(utils.findReplacement('e1', reviews, evals), null);
  });

  // ---------- Affichage des dimensions ----------
  await check('UNKNOWN n’affiche jamais un score 0', () => {
    const display = utils.getDimensionDisplay({
      status: 'UNKNOWN',
      score: null,
      rationale: 'r',
      origin: 'RULE',
      anchors: [],
    });
    assert.equal(display.scoreText, 'Non évalué');
    assert.equal(display.isScored, false);
    assert.notEqual(display.scoreText, '0');
  });

  await check('NOT_APPLICABLE et KNOWN (0,1,2) affichés correctement', () => {
    const na = utils.getDimensionDisplay({ status: 'NOT_APPLICABLE', score: null, rationale: 'r', origin: 'RULE', anchors: [] });
    assert.equal(na.scoreText, 'Non applicable');
    const known = utils.getDimensionDisplay({ status: 'KNOWN', score: 0, rationale: 'r', origin: 'RULE', anchors: [] });
    assert.equal(known.scoreText, '0');
    assert.equal(known.isScored, true);
  });

  // ---------- Validation des formulaires ----------
  await check('Formulaire : rejet sans commentaire refusé, avec commentaire accepté', () => {
    assert.ok(utils.validateCommentForAction('REJECTED', '   '));
    assert.equal(utils.validateCommentForAction('REJECTED', 'motif'), null);
    assert.equal(utils.validateCommentForAction('VALIDATED', ''), null);
  });

  await check('Formulaire : validation du brouillon de correction', () => {
    assert.equal(utils.validateCorrectionDraft(mocks.CRAAP_MOCK_CORRECTION_DRAFT).length, 0);
    const invalid = utils.draftFromEvaluation(mocks.CRAAP_MOCK_EVALUATIONS[0]);
    invalid.authority = { status: 'KNOWN', score: null, rationale: 'x' };
    invalid.currency = { status: 'UNKNOWN', score: 0, rationale: 'x' };
    const errors = utils.validateCorrectionDraft(invalid);
    assert.ok(errors.some((e) => e.field === 'authority.score'));
    assert.ok(errors.some((e) => e.field === 'currency.score'));
  });

  await check('Permissions : PROPRIETAIRE/MANAGER seulement', () => {
    assert.equal(utils.canReviewRole('PROPRIETAIRE'), true);
    assert.equal(utils.canReviewRole('MANAGER'), true);
    assert.equal(utils.canReviewRole('EQUIPE_VEILLE'), false);
    assert.equal(utils.canReviewRole('LECTEUR'), false);
    assert.equal(utils.canReviewRole(null), false);
  });

  // ---------- Couche service mockée ----------
  const listAll = await mockService.craapMockService.listEvaluations('mock-project-x');
  await check('Mock : 5 documents, tous marqués [MOCK]', () => {
    assert.equal(listAll.data.length, 5);
    assert.ok(listAll.data.every((row) => row.title.startsWith('[MOCK]')));
    assert.equal(listAll.total, 5);
    assert.equal(listAll.page, 1);
    assert.equal(listAll.limit, 20);
    assert.equal(listAll.totalPages, 1);
  });

  await check('Mock : états effectifs et compteurs globaux des 5 documents', () => {
    const byId = Object.fromEntries(listAll.data.map((r) => [r.id, r.effectiveState]));
    assert.equal(byId['mock-item-0001'], 'NO_REVIEWS');
    assert.equal(byId['mock-item-0002'], 'VALIDATED');
    assert.equal(byId['mock-item-0003'], 'REJECTED');
    assert.equal(byId['mock-item-0004'], 'CORRECTED');
    assert.equal(byId['mock-item-0005'], 'VALIDATED');
    assert.deepEqual(listAll.counts, {
      NO_REVIEWS: 1,
      VALIDATED: 2,
      REJECTED: 1,
      CORRECTED: 1,
    });
  });

  await check('Mock : filtres projet, état, type de veille (côté serveur)', async () => {
    const byProject = await mockService.craapMockService.listEvaluations('x', { projectId: 'mock-project-b' });
    assert.equal(byProject.total, 2);
    assert.equal(byProject.data.length, 2);
    const byState = await mockService.craapMockService.listEvaluations('x', { state: 'VALIDATED' });
    assert.equal(byState.total, 2);
    assert.equal(byState.data.length, 2);
    // Les compteurs restent calculés sur tous les documents évalués.
    assert.equal(byState.counts.VALIDATED, 2);
    assert.equal(byState.counts.NO_REVIEWS, 1);
    assert.equal(byState.counts.REJECTED, 1);
    assert.equal(byState.counts.CORRECTED, 1);
    const byCorr = await mockService.craapMockService.listEvaluations('x', { state: 'CORRECTED' });
    assert.equal(byCorr.total, 1);
    const byType = await mockService.craapMockService.listEvaluations('x', { monitoringType: 'TECHNOLOGICAL' });
    assert.equal(byType.total, 1);
    const none = await mockService.craapMockService.listEvaluations('x', { state: 'NO_REVIEWS', monitoringType: 'STRATEGIC' });
    assert.equal(none.total, 0);
    assert.equal(none.data.length, 0);
    assert.equal(none.totalPages, 0);
  });

  await check('Mock : pagination serveur sur plusieurs pages', async () => {
    const page1 = await mockService.craapMockService.listEvaluations('x', {}, 1, 2);
    const page2 = await mockService.craapMockService.listEvaluations('x', {}, 2, 2);
    const page3 = await mockService.craapMockService.listEvaluations('x', {}, 3, 2);
    const page4 = await mockService.craapMockService.listEvaluations('x', {}, 4, 2);
    assert.equal(page1.data.length, 2);
    assert.equal(page1.total, 5);
    assert.equal(page1.totalPages, 3);
    assert.equal(page2.data.length, 2);
    assert.equal(page3.data.length, 1);
    assert.equal(page4.data.length, 0);
    assert.equal(page4.total, 5);
    // Aucun doublon entre les pages.
    const ids = [...page1.data, ...page2.data, ...page3.data].map((r) => r.id);
    assert.equal(new Set(ids).size, 5);
    // Les compteurs ne dépendent pas de la page.
    assert.deepEqual(page2.counts, page1.counts);
    // Paramètres invalides : repli sur page 1 / limite 20.
    const fallback = await mockService.craapMockService.listEvaluations('x', {}, 0, 0);
    assert.equal(fallback.page, 1);
    assert.equal(fallback.limit, 20);
  });

  await check('Mapper : enveloppe paginée P0.2 → CraapListResult', () => {
    const mapped = mapper.mapCraapListResponse(
      {
        data: [
          {
            id: 'doc-1',
            title: 'Titre',
            source_name: 'Source',
            published_at: '2026-12-01T00:00:00.000Z',
            monitoring_type: 'TECHNOLOGICAL',
            evaluation_id: 'eval-1',
            evaluated_at: '2026-12-02T00:00:00.000Z',
            effective_state: 'VALIDATED',
          },
          {
            id: 'doc-2',
            title: null,
            source_name: null,
            published_at: null,
            monitoring_type: 'TECHNOLOGICAL',
            evaluation_id: 'eval-2',
            evaluated_at: '2026-12-02T00:00:00.000Z',
            effective_state: 'NO_REVIEWS',
          },
        ],
        total: 2,
        page: 1,
        limit: 20,
        totalPages: 1,
        counts: { NO_REVIEWS: 1, VALIDATED: 1, REJECTED: 0, CORRECTED: 0 },
        project_name: 'Projet test',
        monitoring_type: 'TECHNOLOGICAL',
      },
      'project-1',
    );
    assert.equal(mapped.data.length, 2);
    assert.equal(mapped.data[0].evaluationId, 'eval-1');
    assert.equal(mapped.data[0].effectiveState, 'VALIDATED');
    assert.equal(mapped.data[0].monitoringType, 'TECHNOLOGICAL');
    assert.equal(mapped.data[0].projectName, 'Projet test');
    assert.equal(mapped.data[1].publishedAt, null);
    assert.equal(mapped.data[1].title, 'Document sans titre');
    assert.equal(mapped.total, 2);
    assert.equal(mapped.totalPages, 1);
    assert.equal(mapped.counts.CORRECTED, 0);
    // Champ obligatoire manquant : erreur explicite, aucune valeur inventée.
    assert.throws(
      () =>
        mapper.mapCraapListResponse(
          { data: [], total: 0, page: 1, limit: 20, totalPages: 0 },
          'project-1',
        ),
      (err) => hasErrorName(err, 'CraapDtoError'),
    );
    assert.throws(
      () =>
        mapper.mapCraapListResponse(
          {
            data: [],
            total: 0,
            page: 1,
            limit: 20,
            totalPages: 0,
            counts: { NO_REVIEWS: 0, VALIDATED: 0, REJECTED: 0 },
            project_name: 'P',
          },
          'project-1',
        ),
      (err) => hasErrorName(err, 'CraapDtoError'),
    );
  });

  await check('Mock : détail CORRECTED -> évaluation corrigée effective', async () => {
    const detail = await mockService.craapMockService.getEvaluationDetail('x', 'mock-eval-0401');
    assert.equal(detail.effective.state, 'CORRECTED');
    assert.equal(detail.effective.effectiveEvaluationId, 'mock-eval-0402');
    assert.equal(detail.effective.effectiveEvaluation.id, 'mock-eval-0402');
    assert.equal(detail.evaluations.length, 2);
  });

  await check('Mock : détail REJECTED -> aucune évaluation effective', async () => {
    const detail = await mockService.craapMockService.getEvaluationDetail('x', 'mock-eval-0301');
    assert.equal(detail.effective.state, 'REJECTED');
    assert.equal(detail.effective.effectiveEvaluationId, null);
    assert.equal(detail.effective.effectiveEvaluation, null);
  });

  await check('Mock : état erreur (identifiant inconnu) et erreur simulée', async () => {
    await assert.rejects(
      () => mockService.craapMockService.getEvaluationDetail('x', 'inconnu'),
      (err) => hasErrorCode(err, 'NOT_FOUND'),
    );
    mockService.setCraapMockFailure(true);
    try {
      await assert.rejects(
        () => mockService.craapMockService.listEvaluations('x'),
        (err) => hasErrorCode(err, 'MOCK_FAILURE'),
      );
    } finally {
      mockService.setCraapMockFailure(false);
    }
    const ok = await mockService.craapMockService.listEvaluations('x');
    assert.equal(ok.data.length, 5);
  });

  await check('Mock : submitReview échoue toujours (aucune réussite simulée)', async () => {
    await assert.rejects(
      () =>
        mockService.craapMockService.submitReview({
          craapEvaluationId: 'mock-eval-0201',
          action: 'VALIDATED',
        }),
      (err) => hasErrorCode(err, 'MOCK_READONLY'),
    );
  });

  // ---------- Rendu des composants / états ----------
  await check('Rendu : badge des 4 états', () => {
    for (const state of ['NO_REVIEWS', 'VALIDATED', 'REJECTED', 'CORRECTED']) {
      const out = html(React.createElement(CraapStateBadge, { state }));
      assert.ok(out.includes(`data-testid="craap-state-${state}"`));
    }
  });

  await check('Rendu : bannière état effectif (VALIDATED, REJECTED, CORRECTED, NO_REVIEWS)', () => {
    const detailValidated = {
      state: 'VALIDATED',
      latestReview: { id: 'r1', createdAt: '2026-12-18T10:00:00Z' },
      effectiveEvaluationId: 'e1',
      effectiveEvaluation: { id: 'e1' },
      originEvaluationId: 'e1',
      correctedEvaluationId: null,
    };
    let out = html(React.createElement(CraapEffectiveStateBanner, { effective: detailValidated }));
    assert.ok(out.includes('Évaluation effective'));
    assert.ok(out.includes('e1'));

    out = html(
      React.createElement(CraapEffectiveStateBanner, {
        effective: {
          state: 'REJECTED',
          latestReview: { id: 'r2', createdAt: '2026-12-18T11:00:00Z' },
          effectiveEvaluationId: null,
          effectiveEvaluation: null,
          originEvaluationId: 'e1',
          correctedEvaluationId: null,
        },
      }),
    );
    assert.ok(out.includes('Aucune évaluation effective'));

    out = html(
      React.createElement(CraapEffectiveStateBanner, {
        effective: {
          state: 'CORRECTED',
          latestReview: { id: 'r3', createdAt: '2026-12-18T11:00:00Z' },
          effectiveEvaluationId: 'e2',
          effectiveEvaluation: { id: 'e2' },
          originEvaluationId: 'e1',
          correctedEvaluationId: 'e2',
        },
      }),
    );
    assert.ok(out.includes('Évaluation corrigée effective'));
    assert.ok(out.includes('e2'));

    out = html(
      React.createElement(CraapEffectiveStateBanner, {
        effective: {
          state: 'NO_REVIEWS',
          latestReview: null,
          effectiveEvaluationId: null,
          effectiveEvaluation: null,
          originEvaluationId: null,
          correctedEvaluationId: null,
        },
      }),
    );
    assert.ok(out.includes('Aucune review'));
  });

  await check('Rendu : carte dimension UNKNOWN sans score 0 + ancrages', () => {
    const out = html(
      React.createElement(CraapDimensionCard, {
        name: 'authority',
        dimension: {
          status: 'UNKNOWN',
          score: null,
          rationale: 'Auteur non identifié.',
          origin: 'LLM',
          anchors: [{ field: 'content_clean', quote: 'Citation démo', verificationStatus: 'VERIFIED' }],
        },
      }),
    );
    assert.ok(out.includes('Non évalué'));
    assert.ok(out.includes('data-testid="craap-score-authority">Non évalué<'));
    assert.ok(out.includes('Citation démo'));
    assert.ok(out.includes('Citation vérifiée'));
    assert.ok(!out.includes('data-testid="craap-score-authority">0<'));
  });

  await check('Rendu : historique vide et historique trié avec origine/corrigée', () => {
    let out = html(React.createElement(CraapReviewHistory, { reviews: [] }));
    assert.ok(out.includes('Aucune review enregistrée'));

    const doc4Reviews = mocks.CRAAP_MOCK_REVIEWS.filter(
      (r) => r.processedItemId === 'mock-item-0004',
    );
    const doc4Evals = mocks.CRAAP_MOCK_EVALUATIONS.filter(
      (e) => e.processedItemId === 'mock-item-0004',
    );
    out = html(
      React.createElement(CraapReviewHistory, {
        reviews: doc4Reviews,
        evaluations: doc4Evals,
      }),
    );
    assert.ok(out.includes('mock-review-0004'));
    assert.ok(out.includes('Corrigée'));
    assert.ok(out.includes('Correction du score Accuracy après relecture.'));
    assert.ok(out.includes('Évaluation d’origine : mock-eval-0401'));
    assert.ok(out.includes('Évaluation corrigée : mock-eval-0402'));

    const doc5Reviews = mocks.CRAAP_MOCK_REVIEWS.filter(
      (r) => r.processedItemId === 'mock-item-0005',
    );
    out = html(
      React.createElement(CraapReviewHistory, {
        reviews: [...doc5Reviews].reverse(),
        evaluations: mocks.CRAAP_MOCK_EVALUATIONS,
      }),
    );
    assert.ok(out.indexOf('mock-review-0005') < out.indexOf('mock-review-0006'));
  });

  await check('Rendu : formulaire — rôle LECTEUR => permission refusée', () => {
    const evaluation = mocks.CRAAP_MOCK_EVALUATIONS[0];
    const out = renderForm({
      evaluation,
      reviews: [],
      evaluations: [evaluation],
      role: 'LECTEUR',
      canReview: false,
      projectId: 'p1',
      processedItemId: evaluation.processedItemId,
    });
    assert.ok(out.includes('data-testid="craap-permission-denied"'));
    assert.ok(out.includes('Permission refusée'));
    assert.ok(out.includes('propriétaire du projet'));
    assert.ok(!out.includes('data-testid="craap-action-validate"'));
  });

  await check('Rendu : formulaire — PROPRIETAIRE org sur évaluation courante => actions branchées sur l’API', () => {
    const evaluation = mocks.CRAAP_MOCK_EVALUATIONS.find(
      (e) => e.id === 'mock-eval-0402',
    );
    const out = renderForm({
      evaluation,
      reviews: mocks.CRAAP_MOCK_REVIEWS.filter(
        (r) => r.processedItemId === evaluation.processedItemId,
      ),
      evaluations: mocks.CRAAP_MOCK_EVALUATIONS,
      role: 'PROPRIETAIRE',
      canReview: true,
      projectId: 'p1',
      processedItemId: evaluation.processedItemId,
    });
    assert.ok(out.includes('data-testid="craap-action-validate"'));
    assert.ok(out.includes('data-testid="craap-action-reject"'));
    assert.ok(out.includes('data-testid="craap-action-correct"'));
    assert.ok(out.includes('data-testid="craap-qualification-notice"'));
    assert.ok(out.includes('Qualification utilisée'));
    assert.ok(!out.includes('Mode démonstration'));
    assert.ok(!out.includes('data-testid="craap-review-blocked"'));
  });

  await check('Rendu : formulaire — propriétaire projet sans rôle org => actions autorisées (miroir backend)', () => {
    const evaluation = mocks.CRAAP_MOCK_EVALUATIONS.find(
      (e) => e.id === 'mock-eval-0402',
    );
    const out = renderForm({
      evaluation,
      reviews: mocks.CRAAP_MOCK_REVIEWS.filter(
        (r) => r.processedItemId === evaluation.processedItemId,
      ),
      evaluations: mocks.CRAAP_MOCK_EVALUATIONS,
      role: null,
      canReview: true,
      projectId: 'p1',
      processedItemId: evaluation.processedItemId,
    });
    assert.ok(out.includes('data-testid="craap-action-validate"'));
    assert.ok(!out.includes('data-testid="craap-permission-denied"'));
  });

  await check('Rendu : formulaire — EQUIPE_VEILLE => refusé (review réservée owner/PROPRIETAIRE/MANAGER)', () => {
    const evaluation = mocks.CRAAP_MOCK_EVALUATIONS[0];
    const out = renderForm({
      evaluation,
      reviews: [],
      evaluations: [evaluation],
      role: 'EQUIPE_VEILLE',
      canReview: false,
      projectId: 'p1',
      processedItemId: evaluation.processedItemId,
    });
    assert.ok(out.includes('data-testid="craap-permission-denied"'));
    assert.ok(out.includes('EQUIPE_VEILLE'));
    assert.ok(!out.includes('data-testid="craap-action-validate"'));
  });

  await check('Rendu : formulaire — évaluation remplacée bloque les actions', () => {
    const evaluation = mocks.CRAAP_MOCK_EVALUATIONS.find(
      (e) => e.id === 'mock-eval-0401',
    );
    const out = renderForm({
      evaluation,
      reviews: mocks.CRAAP_MOCK_REVIEWS,
      evaluations: mocks.CRAAP_MOCK_EVALUATIONS,
      role: 'MANAGER',
      canReview: true,
      projectId: 'p1',
      processedItemId: evaluation.processedItemId,
    });
    assert.ok(out.includes('data-testid="craap-review-blocked"'));
    assert.ok(out.includes('remplacée par la correction mock-eval-0402'));
    assert.ok(!out.includes('data-testid="craap-action-validate"'));
  });

  await check('Rendu : états loading, empty, error, permission denied', () => {
    assert.ok(html(React.createElement(states.CraapLoadingState, {})).includes('data-testid="craap-loading"'));
    assert.ok(html(React.createElement(states.CraapEmptyState, {})).includes('data-testid="craap-empty"'));
    const err = html(
      React.createElement(states.CraapErrorState, { message: 'Erreur test', onRetry: () => {} }),
    );
    assert.ok(err.includes('data-testid="craap-error"'));
    assert.ok(err.includes('Erreur test'));
    assert.ok(err.includes('Réessayer'));
    const denied = html(
      React.createElement(states.CraapPermissionDenied, { role: 'EQUIPE_VEILLE' }),
    );
    assert.ok(denied.includes('data-testid="craap-permission-denied"'));
  });

  // ---------- 22 MonitoringType (exhaustivité vs schéma Prisma) ----------
  await check('MonitoringType : 22 libellés alignés sur l’enum Prisma', () => {
    const schemaPath = fileURLToPath(
      new URL('../../backend/prisma/schema.prisma', import.meta.url),
    );
    const schema = readFileSync(schemaPath, 'utf8');
    const match = schema.match(/enum MonitoringType\s*\{([^}]*)\}/);
    assert.ok(match, 'enum MonitoringType introuvable dans schema.prisma');
    const enumValues = match[1]
      .split(/\r?\n/)
      .map((line) => line.replace(/\/\/.*$/, '').trim())
      .filter(Boolean);
    assert.equal(enumValues.length, 22);
    assert.deepEqual(utils.CRAAP_MONITORING_TYPES, enumValues);
    for (const value of enumValues) {
      assert.ok(utils.CRAAP_MONITORING_TYPE_LABEL[value], `libellé manquant: ${value}`);
    }
  });

  // ---------- Mapper DTO (snake_case → camelCase) ----------
  const rawEvaluation = {
    id: 'eval-1',
    project_id: 'proj-1',
    processed_item_id: 'item-1',
    qualification_id: 'qual-1',
    currency_status: 'UNKNOWN',
    currency_score: null,
    currency_rationale: 'Date inconnue.',
    currency_origin: 'RULE',
    currency_anchors: null,
    relevance_status: 'KNOWN',
    relevance_score: 2,
    relevance_rationale: 'Pertinent.',
    relevance_origin: 'RULE',
    relevance_anchors: [],
    authority_status: 'KNOWN',
    authority_score: 0,
    authority_rationale: 'Auteur identifié.',
    authority_origin: 'HUMAN',
    authority_anchors: [
      { field: 'content_clean', quote: 'Extrait', note: null, verified: true, verificationStatus: 'VERIFIED' },
    ],
    accuracy_status: 'NOT_APPLICABLE',
    accuracy_score: null,
    accuracy_rationale: 'Sans objet.',
    accuracy_origin: 'RULE',
    accuracy_anchors: null,
    purpose_status: 'UNKNOWN',
    purpose_score: null,
    purpose_rationale: 'Finalité inconnue.',
    purpose_origin: 'RULE',
    purpose_anchors: null,
    unknowns: ['finalité'],
    limitations: ['extrait seul'],
    origin: 'PROPOSED_RULE',
    input_fingerprint: 'rule:sha256:abc',
    ruleset_version: 'craap-v1',
    prompt_version: null,
    model_used: null,
    created_at: '2026-12-19T10:00:00.000Z',
    created_by_user_id: null,
  };

  await check('Mapper : évaluation Prisma → type frontend (null et UNKNOWN préservés)', () => {
    const mapped = mapper.mapCraapEvaluation(rawEvaluation);
    assert.equal(mapped.projectId, 'proj-1');
    assert.equal(mapped.processedItemId, 'item-1');
    assert.equal(mapped.qualificationId, 'qual-1');
    assert.equal(mapped.inputFingerprint, 'rule:sha256:abc');
    assert.equal(mapped.currency.status, 'UNKNOWN');
    assert.equal(mapped.currency.score, null);
    assert.equal(mapped.relevance.score, 2);
    assert.equal(mapped.authority.score, 0);
    assert.equal(mapped.authority.anchors[0].verificationStatus, 'VERIFIED');
    assert.equal(mapped.accuracy.status, 'NOT_APPLICABLE');
    assert.equal(mapped.accuracy.score, null);
    assert.deepEqual(mapped.unknowns, ['finalité']);
    assert.equal(mapped.createdAt, '2026-12-19T10:00:00.000Z');
  });

  await check('Mapper : champ obligatoire absent => erreur explicite (aucune valeur inventée)', () => {
    const broken = { ...rawEvaluation };
    delete broken.input_fingerprint;
    assert.throws(() => mapper.mapCraapEvaluation(broken), (err) => hasErrorName(err, 'CraapDtoError'));
    const badScore = { ...rawEvaluation, relevance_score: 5 };
    assert.throws(() => mapper.mapCraapEvaluation(badScore), (err) => hasErrorName(err, 'CraapDtoError'));
  });

  await check('Mapper : review et état effectif (snake_case + diagnostics C2)', () => {
    const review = mapper.mapCraapReview({
      id: 'r1',
      project_id: 'proj-1',
      processed_item_id: 'item-1',
      craap_evaluation_id: 'eval-1',
      action: 'CORRECTED',
      reviewer_user_id: 'u1',
      comment: 'Correction',
      idempotency_key: 'key-12345678',
      corrected_evaluation_id: 'eval-2',
      created_at: '2026-12-19T11:00:00.000Z',
    });
    assert.equal(review.craapEvaluationId, 'eval-1');
    assert.equal(review.correctedEvaluationId, 'eval-2');
    assert.equal(review.reviewerName, null);

    const effective = mapper.mapCraapEffective({
      state: 'CORRECTED',
      reviews: [
        {
          id: 'r1', project_id: 'proj-1', processed_item_id: 'item-1',
          craap_evaluation_id: 'eval-1', action: 'CORRECTED', reviewer_user_id: 'u1',
          comment: null, idempotency_key: 'key-12345678',
          corrected_evaluation_id: 'eval-2', created_at: '2026-12-19T11:00:00.000Z',
        },
      ],
      latest_review: {
        id: 'r1', project_id: 'proj-1', processed_item_id: 'item-1',
        craap_evaluation_id: 'eval-1', action: 'CORRECTED', reviewer_user_id: 'u1',
        comment: null, idempotency_key: 'key-12345678',
        corrected_evaluation_id: 'eval-2', created_at: '2026-12-19T11:00:00.000Z',
      },
      effective_evaluation_id: 'eval-2',
      effective_evaluation: { ...rawEvaluation, id: 'eval-2', origin: 'HUMAN_CORRECTION' },
      origin_evaluation_id: 'eval-1',
      corrected_evaluation_id: 'eval-2',
      resolution_issue: null,
      resolution_detail: null,
      superseded_edges: [{ origin_id: 'eval-1', target_id: 'eval-0', created_at: null }],
    });
    assert.equal(effective.effectiveEvaluationId, 'eval-2');
    assert.equal(effective.effectiveEvaluation.origin, 'HUMAN_CORRECTION');
    assert.equal(effective.latestReview.id, 'r1');
    assert.equal(effective.supersededEdges[0].originId, 'eval-1');
  });

  await check('Mapper : brouillon de correction (HUMAN, score null si UNKNOWN, qualificationId C4)', () => {
    const draft = utils.draftFromEvaluation(mapper.mapCraapEvaluation(rawEvaluation));
    assert.equal(draft.qualificationId, 'qual-1');
    const payload = mapper.mapCorrectionDraft(draft);
    assert.equal(payload.qualificationId, 'qual-1');
    assert.equal(payload.currency.status, 'UNKNOWN');
    assert.equal(payload.currency.score, null);
    assert.equal(payload.currency.origin, 'HUMAN');
    assert.equal(payload.relevance.score, 2);
    assert.equal(payload.origin, undefined, 'origin d’évaluation imposé par le serveur');
  });

  await check('Erreurs API CRAAP : 400/403/404/409 et réseau distincts', () => {
    const mk = (status, message) => ({ isAxiosError: true, response: { status, data: { message } }, message: 'x' });
    assert.equal(service.describeCraapError(mk(400, 'champ invalide')).kind, 'VALIDATION');
    assert.equal(service.describeCraapError(mk(403, 'interdit')).kind, 'FORBIDDEN');
    assert.equal(service.describeCraapError(mk(404, 'absent')).kind, 'NOT_FOUND');
    assert.equal(service.describeCraapError(mk(409, 'remplacée')).kind, 'CONFLICT');
    assert.equal(service.describeCraapError({ isAxiosError: true, code: 'ERR_NETWORK', message: 'Network Error' }).kind, 'NETWORK');
    assert.equal(service.CRAAP_MODE_MOCK, false, 'le parcours normal utilise l’API réelle');
  });

  await check('Erreur DTO CRAAP : classée INVALID_RESPONSE, jamais réseau (P0.4)', () => {
    const dtoError = new mapper.CraapDtoError('currency_status');
    const described = service.describeCraapError(dtoError);
    assert.equal(described.kind, 'INVALID_RESPONSE');
    assert.match(described.message, /champ : currency_status/);
    assert.notEqual(described.kind, 'NETWORK');
  });

  await check('Signaux : service API réel, sans mock et sans écriture (P0.3)', async () => {
    // Le panneau est alimenté par GET .../signals : aucun mock, aucun POST.
    const source = readFileSync(
      fileURLToPath(new URL('../src/services/craapService.ts', import.meta.url)),
      'utf8',
    );
    const detail = readFileSync(
      fileURLToPath(new URL('../src/pages/projects/ProjectCraapDetailPage.tsx', import.meta.url)),
      'utf8',
    );
    assert.match(source, /documents\/\$\{processedItemId\}\/signals/);
    assert.ok(
      !/from\s+['"]\.\/craapMocks['"]|craapMockService/.test(source),
      'aucun import de mock dans le service CRAAP',
    );
    assert.match(detail, /data-testid="craap-signals-panel"/);
    assert.match(detail, /Indications Currency \/ Relevance recalculées par le serveur/);
    assert.ok(!/signals\.(mutate|post)/.test(detail), 'le panneau ne déclenche aucune action');
  });

  // ---------- Premier consommateur CRAAP : panneau du document ----------
  await check('Consommateur : sélection déterministe de l’évaluation la plus récente', () => {
    assert.equal(utils.pickLatestEvaluation([]), null);
    const older = { ...mocks.CRAAP_MOCK_EVALUATIONS[0], id: 'e-old', createdAt: '2026-01-01T00:00:00.000Z' };
    const recent = { ...mocks.CRAAP_MOCK_EVALUATIONS[0], id: 'e-new', createdAt: '2026-02-01T00:00:00.000Z' };
    const input = [older, recent];
    const picked = utils.pickLatestEvaluation(input);
    assert.equal(picked.id, 'e-new');
    assert.equal(input[0].id, 'e-old', 'aucune mutation de l’entrée');
    const tieA = { ...older, id: 'aaa', createdAt: '2026-02-01T00:00:00.000Z' };
    const tieB = { ...older, id: 'zzz', createdAt: '2026-02-01T00:00:00.000Z' };
    assert.equal(utils.pickLatestEvaluation([tieA, tieB]).id, 'zzz');
  });

  const renderPanel = (props) =>
    renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/projects/p1/processed-items'] },
        React.createElement(CraapDocumentPanel, {
          projectId: 'p1',
          evaluations: [],
          isLoading: false,
          errorMessage: null,
          ...props,
        }),
      ),
    );

  await check('Rendu : panneau document — évaluation existante, 5 dimensions séparées, sans score global', () => {
    const evaluation = mocks.CRAAP_MOCK_EVALUATIONS[0];
    const out = renderPanel({ evaluations: [evaluation] });
    assert.ok(out.includes('data-testid="craap-document-panel"'));
    assert.ok(out.includes('data-testid="craap-document-evaluated"'));
    for (const name of ['currency', 'relevance', 'authority', 'accuracy', 'purpose']) {
      assert.ok(out.includes(`data-testid="craap-dimension-${name}"`), `dimension ${name} absente`);
    }
    assert.ok(out.includes('Indicateur distinct de la Qualification et du QCV'));
    assert.ok(!/score global/i.test(out.replace('Aucun score global n’est calculé.', '')));
    assert.ok(out.includes(`/projects/p1/craap/evaluations/${evaluation.id}`));
  });

  await check('Rendu : panneau document — document non évalué affiché « Non évalué »', () => {
    const out = renderPanel({ evaluations: [] });
    assert.ok(out.includes('data-testid="craap-document-empty"'));
    assert.ok(out.includes('Non évalué'));
    assert.ok(!out.includes('data-testid="craap-document-evaluated"'));
    assert.ok(!/score 0|moyenne/i.test(out));
  });

  await check('Rendu : panneau document — chargement et erreur distincts du non évalué', () => {
    const loading = renderPanel({ isLoading: true });
    assert.ok(loading.includes('data-testid="craap-document-loading"'));
    assert.ok(!loading.includes('Non évalué'));
    const error = renderPanel({ errorMessage: 'Service indisponible', onRetry: () => {} });
    assert.ok(error.includes('data-testid="craap-document-error"'));
    assert.ok(error.includes('Évaluation CRAAP indisponible'));
    assert.ok(error.includes('Service indisponible'));
    assert.ok(error.includes('Réessayer'));
    assert.ok(!error.includes('data-testid="craap-document-empty"'));
  });

  await check('Rendu : panneau document — historique signalé quand plusieurs évaluations', () => {
    const e1 = { ...mocks.CRAAP_MOCK_EVALUATIONS[0], id: 'e-old', createdAt: '2026-01-01T00:00:00.000Z' };
    const e2 = { ...mocks.CRAAP_MOCK_EVALUATIONS[0], id: 'e-new', createdAt: '2026-02-01T00:00:00.000Z' };
    const out = renderPanel({ evaluations: [e1, e2] });
    assert.ok(out.includes('data-testid="craap-document-history-note"'));
    assert.ok(out.includes('/craap/evaluations/e-new'));
  });

  await check('Consommateur : route existante utilisée, aucun mock, page documents branchée', () => {
    const source = readFileSync(
      fileURLToPath(new URL('../src/services/craapService.ts', import.meta.url)),
      'utf8',
    );
    assert.match(source, /documents\/\$\{processedItemId\}\/evaluations/);
    assert.match(source, /listDocumentEvaluations/);
    const page = readFileSync(
      fileURLToPath(new URL('../src/pages/projects/ProjectProcessedItemsPage.tsx', import.meta.url)),
      'utf8',
    );
    assert.match(page, /CraapDocumentPanel/);
    assert.match(page, /craapService\.listDocumentEvaluations/);
    assert.ok(!/craapMockService/.test(page), 'aucun mock dans la page documents');
  });

  const failed = results.filter((r) => !r.ok);
  console.log(`\nRésumé : ${results.length - failed.length}/${results.length} contrôles passés.`);
  if (failed.length > 0) {
    process.exitCode = 1;
  }
} finally {
  await server.close();
}
