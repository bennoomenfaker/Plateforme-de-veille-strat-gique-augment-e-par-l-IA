/**
 * Contrôles UI — persistance stratégique (onglet Synthèse stratégique).
 * Exécution : `cd frontend && node scripts/strategic-insights-ui-check.mjs`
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

const server = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' });

try {
  const mod = await server.ssrLoadModule('/src/components/StrategicInsightsPanel.tsx');
  const Panel = mod.default;
  const DetailCard = mod.StrategicInsightDetailCard;

  const listPayload = {
    data: [
      {
        id: 'i1', project_id: 'p1', type: 'STRATEGIC', category: 'OPPORTUNITY', status: 'PROPOSED',
        origin: 'LLM_VALIDATED_TWO_STAGE', title: 'Ouverture marché', description: 'Demande croissante.',
        confidence: 0, evidence_count: 1, source_enriched_item_id: 'e1', analysis_version: 1,
        evidence_links_count: 1, hypothesis_links_count: 1,
        created_at: '2026-12-22T10:00:00.000Z', updated_at: '2026-12-22T10:00:00.000Z',
      },
      {
        id: 'i2', project_id: 'p1', type: 'STRATEGIC', category: 'THREAT', status: 'PROPOSED',
        origin: 'LLM_VALIDATED_TWO_STAGE', title: 'Nouveau concurrent', description: 'Acteur actif.',
        confidence: 0, evidence_count: 1, source_enriched_item_id: 'e1', analysis_version: 1,
        evidence_links_count: 1, hypothesis_links_count: 0,
        created_at: '2026-12-22T09:00:00.000Z', updated_at: '2026-12-22T09:00:00.000Z',
      },
    ],
    total: 2, page: 1, limit: 20, totalPages: 2,
  };

  const renderPanel = (payload) => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qc.setQueryData(['strategic-insights', 'p1', '', '', 1], payload);
    return renderToStaticMarkup(
      React.createElement(QueryClientProvider, { client: qc },
        React.createElement(MemoryRouter, { initialEntries: ['/'] },
          React.createElement(Panel, { projectId: 'p1' }),
        ),
      ),
    );
  };

  await check('Labels : 4 catégories stratégiques', () => {
    assert.deepEqual(Object.keys(mod.STRATEGIC_CATEGORY_LABEL).sort(), ['ADVANTAGE', 'OPPORTUNITY', 'RISK', 'THREAT']);
    assert.equal(mod.STRATEGIC_CATEGORY_LABEL.OPPORTUNITY, 'Opportunité');
    assert.equal(mod.STRATEGIC_CATEGORY_LABEL.THREAT, 'Menace');
    assert.equal(mod.STRATEGIC_CATEGORY_LABEL.RISK, 'Risque');
    assert.equal(mod.STRATEGIC_CATEGORY_LABEL.ADVANTAGE, 'Avantage');
  });

  await check('Rendu liste : filtres, lignes et compteurs de liens', () => {
    const out = renderPanel(listPayload);
    assert.ok(out.includes('data-testid="strategic-panel"'));
    for (const label of ['Toutes', 'Opportunité', 'Menace', 'Risque', 'Avantage']) {
      assert.ok(out.includes(label), `filtre ${label} absent`);
    }
    assert.equal((out.match(/data-testid="strategic-insight-row"/g) ?? []).length, 2);
    assert.ok(out.includes('Ouverture marché'));
    assert.ok(out.includes('1 preuve(s)'));
    assert.ok(out.includes('Générer les insights stratégiques'));
    assert.ok(out.includes('data-testid="strategic-status-filters"'));
    for (const statusLabel of ['Tous statuts', 'Proposé', 'Validé', 'Rejeté']) {
      assert.ok(out.includes(statusLabel), `filtre statut ${statusLabel} absent`);
    }
    assert.ok(out.includes('data-testid="strategic-pagination"'));
    assert.ok(out.includes('Page 1 / 2'));
    assert.ok(out.includes('Précédent'));
    assert.ok(out.includes('Suivant'));
  });

  await check('Rendu liste vide : état explicite', () => {
    const out = renderPanel({ data: [], total: 0, page: 1, limit: 20, totalPages: 0 });
    assert.ok(out.includes('data-testid="strategic-empty"'));
  });

  await check('Rendu détail : preuves et hypothèses évaluées séparées', () => {
    const out = renderToStaticMarkup(React.createElement(DetailCard, {
      detail: {
        insight: {
          id: 'i1', category: 'RISK', status: 'PROPOSED', title: 'Dépendance fournisseur',
          description: 'Fournisseur unique.', created_at: '2026-12-22T10:00:00.000Z',
        },
        evidence: [{
          id: 'ev1', claim: 'Fait vérifié', quote: 'Citation exacte', polarity: 'NEUTRAL',
          source_url: 'https://example.test/a',
          document: { title: 'Rapport source', source_name: 'Source A', article_url: 'https://example.test/a' },
        }],
        hypothesis_evaluations: [{
          id: 'he1', status: 'SUPPORTED', weighted_score: 0.75, status_reason: 'SUPPORTED',
          exploitable_evidence_count: 3, independent_evidence_count: 2,
        }],
      },
    }));
    assert.ok(out.includes('data-testid="strategic-detail"'));
    assert.ok(out.includes('Fait vérifié'));
    assert.ok(out.includes('Citation exacte'));
    assert.ok(out.includes('Rapport source'));
    assert.ok(out.includes('data-testid="strategic-hypotheses-section"'));
    assert.ok(out.includes('Supportée'));
    assert.ok(out.includes('QCV 0.75'));
    assert.ok(out.includes('Indicateur qualitatif distinct de la Qualification, du QCV et de CRAAP'));
    assert.ok(!/score global\s*[:=]\s*\d/i.test(out));
  });

  await check('Rendu détail sans preuve ni hypothèse : messages explicites', () => {
    const out = renderToStaticMarkup(React.createElement(DetailCard, {
      detail: {
        insight: { id: 'i1', category: 'THREAT', status: 'PROPOSED', title: 'T', description: 'D', created_at: null },
        evidence: [],
        hypothesis_evaluations: [],
      },
    }));
    assert.ok(out.includes('data-testid="strategic-no-evidence"'));
    assert.ok(out.includes('Aucune évaluation d’hypothèse liée'));
  });

  await check('Branchement : onglet et service API réels, sans mock', () => {
    const page = readFileSync(fileURLToPath(new URL('../src/pages/projects/ProjectInsightDashboardPage.tsx', import.meta.url)), 'utf8');
    assert.match(page, /StrategicInsightsPanel/);
    assert.match(page, /Synthèse stratégique/);
    const api = readFileSync(fileURLToPath(new URL('../src/services/api.ts', import.meta.url)), 'utf8');
    assert.match(api, /strategic\/generate\/\$\{projectId\}/);
    assert.match(api, /insight-engine\/strategic\/\$\{projectId\}/);
    const component = readFileSync(fileURLToPath(new URL('../src/components/StrategicInsightsPanel.tsx', import.meta.url)), 'utf8');
    assert.match(component, /status \? \{ status \} : \{\}/);
    assert.match(component, /limit: PAGE_SIZE/);
    assert.ok(!/mock/i.test(component), 'aucun mock dans le panneau');
  });

  const failed = results.filter((r) => !r.ok);
  console.log(`\nRésumé : ${results.length - failed.length}/${results.length} contrôles passés.`);
  if (failed.length > 0) process.exitCode = 1;
} finally {
  await server.close();
}
