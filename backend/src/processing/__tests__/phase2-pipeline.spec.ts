import { classifyOccurrenceRelation } from '../deduplication-classifier';
import { extractStructuredSignals } from '../fact-prep';
import {
  classifyDocumentStrategically,
  formatStableCode,
} from '../../qualification/classification/strategic-classifier';

describe('Phase 2 — déduplication multi-niveaux, pré-extraction & classification', () => {
  it('détecte EXACT_SHA256, CANONICAL_URL et SYNDICATION_REPUBLICATION en conservant les occurrences', () => {
    const base = {
      id: 'doc-1',
      rawHash: 'hash-abc',
      title: 'Lancement d’un nouveau corridor énergétique solaire',
      contentClean:
        'Un nouveau corridor énergétique solaire est annoncé entre plusieurs opérateurs industriels pour accélérer la transition bas-carbone dans la région méditerranéenne.',
      articleUrl: 'https://source-a.example/corridor?utm_source=twitter',
      sourceName: 'Source A',
    };

    const exactHash = classifyOccurrenceRelation(
      { ...base, id: 'doc-2', sourceName: 'Source A' },
      [base],
    );
    expect(exactHash.kind).toBe('EXACT_SHA256');
    expect(exactHash.independent_source).toBe(false);

    const sameUrl = classifyOccurrenceRelation(
      {
        ...base,
        id: 'doc-3',
        rawHash: 'other-hash',
        articleUrl: 'https://www.source-a.example/corridor/#section',
      },
      [base],
    );
    expect(sameUrl.kind).toBe('CANONICAL_URL');
    expect(sameUrl.independent_source).toBe(false);

    const syndication = classifyOccurrenceRelation(
      {
        ...base,
        id: 'doc-4',
        rawHash: 'diff-hash',
        articleUrl: 'https://source-b.example/reprise-corridor',
        sourceName: 'Source B',
      },
      [base],
    );
    expect(syndication.kind).toBe('SYNDICATION_REPUBLICATION');
    expect(syndication.independent_source).toBe(false);
    expect(syndication.original_source_name).toBe('Source A');

    const unique = classifyOccurrenceRelation(
      {
        id: 'doc-5',
        rawHash: 'unique-hash',
        title: 'Résultats trimestriels du secteur bancaire européen',
        contentClean:
          'Les grandes banques européennes publient des résultats trimestriels contrastés sous l’effet des taux directeurs et de la demande de crédit.',
        articleUrl: 'https://source-c.example/banques',
        sourceName: 'Source C',
      },
      [base],
    );
    expect(unique.kind).toBe('UNIQUE');
    expect(unique.independent_source).toBe(true);
  });

  it('extrait chiffres, dates UTC, acronymes et ancres de paragraphes avec offsets', () => {
    const signals = extractStructuredSignals(
      'Le projet mobilise 250 millions € et vise une hausse de 18% dès le 2026-12-15 avec l’aide de l’UE.\n\nUn second rapport du 05/01/2027 détaillera le déploiement industriel de 120 MW supplémentaires.',
    );
    expect(signals.figures.some((f) => f.kind === 'PERCENT' && f.value.includes('18'))).toBe(true);
    expect(signals.figures.some((f) => f.kind === 'CURRENCY')).toBe(true);
    expect(signals.figures.some((f) => f.kind === 'QUANTITY')).toBe(true);
    expect(signals.dates.map((d) => d.raw)).toEqual(
      expect.arrayContaining(['2026-12-15', '05/01/2027']),
    );
    expect(signals.acronyms).toContain('UE');
    expect(signals.citation_anchors.length).toBeGreaterThanOrEqual(2);
  });

  it('classifie un document sur plusieurs axes/hypothèses/questions et garde les 7 dimensions séparées', () => {
    const ctx = {
      project: { id: 'prj-123456', nom: 'Veille Énergie', keywords: ['énergie', 'solaire'] },
      objectives: [{ id: 'obj-1', content: 'Suivre la transition solaire', priority: 1 }],
      axes: [{ id: 'ax-1', objective_id: 'obj-1', name: 'Concurrence solaire' }],
      hypotheses: [{ id: 'hyp-1', axis_id: 'ax-1', content: 'La baisse de prix des panneaux menace les marges' }],
      questions: [{ id: 'qst-1', hypothesis_id: 'hyp-1', question: 'Quel impact sur les marges solaires ?' }],
      actors: [{ id: 'act-1', name: 'SolarCorp', aliases: ['SC'] }],
      perimeters: [{ id: 'per-1', name: 'Maghreb', type: 'GEOGRAPHIC', value: 'Maghreb' }],
    };

    const cls = classifyDocumentStrategically(
      {
        id: 'doc-abcdef',
        title: 'SolarCorp annonce une baisse de prix sur le marché solaire',
        contentClean:
          'Ce communiqué analyse une menace sur les marges des acteurs énergie solaire.',
        publishedAt: new Date().toISOString(),
        language: 'fr',
        qualificationDecision: 'KEEP',
        geoDecision: 'DIRECT',
      },
      ctx,
    );

    expect(cls.doc_code).toBe(formatStableCode('DOC', 'doc-abcdef'));
    expect(cls.project_code).toBe(formatStableCode('PRJ', 'prj-123456'));
    expect(cls.axis_ids).toContain('ax-1');
    expect(cls.hypothesis_ids).toContain('hyp-1');
    expect(cls.actor_names).toContain('SolarCorp');
    expect(cls.strategic_nature).toBe('THREAT');
    expect(cls.status).toBe('ASSIGNED');
    expect(cls.dimensions.geographic.status).toBe('RELEVANT');
    expect(cls.dimensions.actor.status).toBe('RELEVANT');
    expect(cls.dimensions.thematic.status).toBe('RELEVANT');
  });

  it('classe en UNASSIGNED sans rattachement fiable et garde les dates inconnues en UNKNOWN', () => {
    const cls = classifyDocumentStrategically(
      { id: 'doc-empty', title: 'Brève sans rapport', contentClean: 'Texte court sans lien.' },
      {
        project: { id: 'p-1', nom: 'Test', keywords: ['biotech'] },
        objectives: [],
        axes: [{ id: 'a-1', objective_id: 'o-1', name: 'Réglementation pharmaceutique' }],
        hypotheses: [],
        questions: [],
        actors: [],
        perimeters: [],
      },
    );
    expect(cls.status).toBe('UNASSIGNED');
    expect(cls.dimensions.temporal.status).toBe('UNKNOWN');
    expect(cls.dimensions.geographic.status).toBe('UNKNOWN');
  });
});
