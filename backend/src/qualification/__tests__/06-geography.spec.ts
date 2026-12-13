import { qualifyDocument } from '../qualification.engine';
import { buildConfig, document, keyword, perimeter, reasonCodes } from './test-fixtures';

describe('6. Géographie : alias/ISO, hors périmètre, inconnu, non configuré', () => {
  it('(a) reconnaît un alias / code ISO comme une correspondance directe', () => {
    const config = buildConfig({
      perimeters: [
        perimeter({ name: 'Tunisie', aliases: ['TN', 'Tunisia'], iso_code: 'TN' }),
      ],
    });

    const result = qualifyDocument({
      projectId: 'p-geo-a',
      config,
      document: document({
        title: 'Tourism outlook',
        contentClean: 'Tunisia expects more visitors this year.',
      }),
    });

    expect(result.geoDecision).toBe('DIRECT');
    expect(result.foundPerimeters).toEqual(['tunisie']);
    expect(result.geoScore).toBe(1);
  });

  it('(b) un pays hors périmètre donne OUT_OF_SCOPE et bloque KEEP', () => {
    const config = buildConfig({
      keywords: [keyword({ phrase: 'acquisition', group: 'REQUIRED' })],
      perimeters: [perimeter({ name: 'Tunisie' })],
    });

    const result = qualifyDocument({
      projectId: 'p-geo-b',
      config,
      document: document({
        title: 'Acquisition au Maroc',
        contentClean: 'Une acquisition est annoncée au Maroc.',
      }),
    });

    expect(result.geoDecision).toBe('OUT_OF_SCOPE');
    expect(result.geoScore).toBe(0);
    expect(result.decision).toBe('REVIEW');
    expect(reasonCodes(result)).toContain('GEO_OUT_OF_SCOPE');
  });

  it('(c) aucune mention géographique donne UNKNOWN', () => {
    const config = buildConfig({
      perimeters: [perimeter({ name: 'Tunisie' })],
    });

    const result = qualifyDocument({
      projectId: 'p-geo-c',
      config,
      document: document({
        title: 'Nouvelle plateforme de réservation',
        contentClean: 'Une plateforme numérique voit le jour.',
      }),
    });

    expect(result.geoDecision).toBe('UNKNOWN');
  });

  it('(d) sans périmètre configuré, la dimension est explicitement non configurée', () => {
    const config = buildConfig({ perimeters: [] });

    const result = qualifyDocument({
      projectId: 'p-geo-d',
      config,
      document: document({
        title: 'Document sans périmètre',
        contentClean: 'Un contenu sans mention géographique.',
      }),
    });

    expect(result.geoDecision).toBe('UNKNOWN');
    const codes = reasonCodes(result);
    expect(codes).toContain('GEO_NOT_CONFIGURED');
    expect(codes).toContain('PERIMETERS_NOT_CONFIGURED');
  });

  it('(e) utilise le référentiel « hors périmètre » propre au projet (T-5.12)', () => {
    const config = buildConfig({
      project: {
        qualification_config: { geo_reference_terms: ['Japon'] },
        qualification_config_version: 1,
      },
      perimeters: [perimeter({ name: 'Tunisie' })],
    });

    expect(config.geoReferenceTerms).toEqual(['Japon']);

    const japan = qualifyDocument({
      projectId: 'p-geo-e',
      config,
      document: document({
        title: 'Le Japon accélère',
        contentClean: "Le Japon annonce un nouveau programme d'acquisition.",
      }),
    });
    expect(japan.geoDecision).toBe('OUT_OF_SCOPE');
    expect(
      japan.reasons.find((item) => item.code === 'GEO_OUT_OF_SCOPE')?.evidence,
    ).toMatchObject({ term: 'japon' });

    // Un pays présent dans le défaut générique mais absent du référentiel
    // projet n'est plus classé « hors périmètre ».
    const morocco = qualifyDocument({
      projectId: 'p-geo-e',
      config,
      document: document({
        title: 'Le Maroc accélère',
        contentClean: 'Le Maroc annonce un nouveau programme.',
      }),
    });
    expect(morocco.geoDecision).toBe('UNKNOWN');
  });

  it('(f) un référentiel vide ou absent retombe sur le défaut générique', () => {
    const empty = buildConfig({
      project: {
        qualification_config: { geo_reference_terms: [] },
        qualification_config_version: 1,
      },
      perimeters: [perimeter({ name: 'Tunisie' })],
    });
    expect(empty.geoReferenceTerms.length).toBeGreaterThan(0);

    const result = qualifyDocument({
      projectId: 'p-geo-f',
      config: empty,
      document: document({
        title: 'Acquisition au Maroc',
        contentClean: 'Une acquisition est annoncée au Maroc.',
      }),
    });
    expect(result.geoDecision).toBe('OUT_OF_SCOPE');
  });

  it('(g) normalise accents et apostrophes du référentiel configuré', () => {
    const config = buildConfig({
      project: {
        qualification_config: {
          geo_reference_terms: ['Côte d’Ivoire'],
        },
        qualification_config_version: 1,
      },
      perimeters: [perimeter({ name: 'Tunisie' })],
    });

    const result = qualifyDocument({
      projectId: 'p-geo-g',
      config,
      document: document({
        title: "La Côte d'Ivoire accélère",
        contentClean: "La Côte d'Ivoire annonce un programme.",
      }),
    });
    expect(result.geoDecision).toBe('OUT_OF_SCOPE');
  });

  it('(h) isole le référentiel entre deux projets (T-5.12, vérification)', () => {
    const projectA = buildConfig({
      project: {
        qualification_config: { geo_reference_terms: ['Japon'] },
        qualification_config_version: 1,
      },
      perimeters: [perimeter({ name: 'Tunisie' })],
    });
    const projectB = buildConfig({
      project: {
        qualification_config: { geo_reference_terms: ['Maroc'] },
        qualification_config_version: 1,
      },
      perimeters: [perimeter({ name: 'Tunisie' })],
    });

    const japanDoc = document({
      title: 'Le Japon accélère',
      contentClean: 'Le Japon annonce un nouveau programme.',
    });
    const moroccoDoc = document({
      title: 'Le Maroc accélère',
      contentClean: 'Le Maroc annonce un nouveau programme.',
    });

    // Le même document change de décision selon le seul référentiel du projet :
    // aucune configuration n'est partagée entre A et B.
    expect(
      qualifyDocument({ projectId: 'p-geo-h-a', config: projectA, document: japanDoc })
        .geoDecision,
    ).toBe('OUT_OF_SCOPE');
    expect(
      qualifyDocument({ projectId: 'p-geo-h-b', config: projectB, document: japanDoc })
        .geoDecision,
    ).toBe('UNKNOWN');
    expect(
      qualifyDocument({ projectId: 'p-geo-h-a', config: projectA, document: moroccoDoc })
        .geoDecision,
    ).toBe('UNKNOWN');
    expect(
      qualifyDocument({ projectId: 'p-geo-h-b', config: projectB, document: moroccoDoc })
        .geoDecision,
    ).toBe('OUT_OF_SCOPE');
  });
});
