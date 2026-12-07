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
});
