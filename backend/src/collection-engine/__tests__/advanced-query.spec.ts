import {
  adaptQueryForConnector,
  canonicalizeCollectionUrl,
  evaluateCollectionRules,
  normalizeMultilingual,
  parseAdvancedQuery,
} from '../filters/advanced-query';
import {
  extractRichMetadata,
  extractSitemapUrls,
} from '../connectors/html-extract';

describe('Advanced Google-Alerts-style query engine', () => {
  it('parse AND / OR / NOT, phrases exactes, exclusions et site:', () => {
    const parsed = parseAdvancedQuery(
      '("énergie solaire" OR solar) AND Tunisie -emploi -"appel d\'offres" site:reuters.com -site:spam.example',
    );
    expect(parsed.ast).not.toBeNull();
    expect(parsed.includedSites).toEqual(['reuters.com']);
    expect(parsed.excludedSites).toEqual(['spam.example']);
    expect(parsed.inlineExclusions).toContain('emploi');
    expect(parsed.inlineExclusions).toContain("appel d'offres");
    expect(parsed.positiveTerms).toEqual(
      expect.arrayContaining(['énergie solaire', 'solar', 'Tunisie']),
    );
  });

  it('normalise les accents français et les diacritiques/variantes arabes', () => {
    expect(normalizeMultilingual('Énergie Solaire')).toBe('energie solaire');
    expect(normalizeMultilingual('الطَّاقَة الشَّمْسِيَّة')).toBe(
      normalizeMultilingual('الطاقه الشمسيه'),
    );
  });

  it('applique la requête, les synonymes et les 3 types d’exclusions sans perte silencieuse', () => {
    const keepItem = {
      title: 'Nouveau parc photovoltaïque en Tunisie',
      summary: 'Projet de production propre',
      content: 'Investissement majeur dans le solaire.',
      url: 'https://www.reuters.com/energy/tunisia-solar/?utm_source=rss&id=42#top',
      language: 'fr',
      publishedAt: '2026-12-10T10:00:00Z',
    };

    const rules = {
      query: '("énergie solaire" OR solar) AND Tunisie site:reuters.com',
      synonyms: [{ canonical: 'solar', aliases: ['photovoltaïque'] }],
      languages: ['fr', 'en'],
      dateFrom: '2026-12-01T00:00:00Z',
      exclusions: [
        { term: 'recrutement', severity: 'STRICT' as const },
        { term: 'rumeur', severity: 'SOFT' as const },
        { term: 'tribune', severity: 'CONTEXTUAL' as const },
      ],
    };

    const keepTrace = evaluateCollectionRules(keepItem, rules);
    expect(keepTrace.decision).toBe('KEEP');
    expect(keepTrace.matchedTerms).toContain('photovoltaïque');
    expect(keepTrace.canonicalUrl).toBe('https://reuters.com/energy/tunisia-solar?id=42');

    const softTrace = evaluateCollectionRules(
      { ...keepItem, content: 'Rumeur de parc photovoltaïque en Tunisie.' },
      rules,
    );
    expect(softTrace.decision).toBe('REVIEW');
    expect(softTrace.rulesTriggered).toContain('EXCLUSION_SOFT');

    const contextualTrace = evaluateCollectionRules(
      { ...keepItem, content: 'Une tribune sur le solaire.' },
      rules,
    );
    expect(contextualTrace.decision).toBe('REVIEW');
    expect(contextualTrace.rulesTriggered).toContain('EXCLUSION_CONTEXTUAL');

    const strictTrace = evaluateCollectionRules(
      { ...keepItem, content: 'Offre de recrutement pour ingénieur.' },
      rules,
    );
    expect(strictTrace.decision).toBe('REJECT');
    expect(strictTrace.rulesTriggered).toContain('EXCLUSION_STRICT');
    expect(strictTrace.reasons.length).toBeGreaterThan(0);
  });

  it('gère les valeurs manquantes (date / langue) en REVIEW plutôt qu’en rejet silencieux', () => {
    const trace = evaluateCollectionRules(
      { title: 'Article sans métadonnées', content: 'Contenu générique' },
      { languages: ['fr'], dateFrom: '2026-01-01T00:00:00Z' },
    );
    expect(trace.decision).toBe('REVIEW');
    expect(trace.rulesTriggered).toContain('LANGUAGE_UNKNOWN');
    expect(trace.rulesTriggered).toContain('DATE_UNKNOWN');
  });

  it('adapte les requêtes aux capacités réelles des connecteurs', () => {
    const rss = adaptQueryForConnector({ query: 'IA AND Europe -emploi' }, 'RSS');
    expect(rss.nativeQuerySupported).toBe(false);
    expect(rss.postFilterRequired).toBe(true);
    expect(rss.warnings.length).toBeGreaterThan(0);

    const api = adaptQueryForConnector({ query: 'IA AND Europe -emploi' }, 'API');
    expect(api.nativeQuerySupported).toBe(true);
    expect(api.appliedNativeQuery).toBe('IA Europe');
  });

  it('canonicalise les URLs en retirant tracking & fragments et en triant les params', () => {
    expect(
      canonicalizeCollectionUrl('https://www.Example.com/news/?utm_medium=email&b=2&a=1#sec'),
    ).toBe('https://example.com/news?a=1&b=2');
  });

  it('extrait les métadonnées HTML et les URLs de sitemap XML', () => {
    const html = `
      <html lang="fr-FR">
        <head>
          <meta name="description" content="Résumé éditorial" />
          <meta name="author" content="Jean Dupont" />
          <meta property="og:site_name" content="Journal Eco" />
          <link rel="canonical" href="/articles/42" />
          <link rel="next" href="/page/2" />
        </head>
        <body></body>
      </html>
    `;
    const meta = extractRichMetadata(html, 'https://example.com/page/1');
    expect(meta).toEqual({
      description: 'Résumé éditorial',
      author: 'Jean Dupont',
      publisher: 'Journal Eco',
      language: 'fr',
      canonicalUrl: 'https://example.com/articles/42',
      nextPageUrl: 'https://example.com/page/2',
      documentType: null,
    });

    const xml = `
      <urlset>
        <url><loc>https://example.com/a</loc></url>
        <url><loc>https://example.com/b</loc></url>
        <url><loc>ftp://invalid.example/c</loc></url>
      </urlset>
    `;
    expect(extractSitemapUrls(xml)).toEqual([
      'https://example.com/a',
      'https://example.com/b',
    ]);
  });
});
