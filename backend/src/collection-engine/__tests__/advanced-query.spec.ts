import {
  adaptQueryForConnector,
  canonicalizeCollectionUrl,
  computeRulesHash,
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
    expect(parsed.syntaxErrors).toEqual([]);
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

  it('supporte les jokers (*), la recherche de proximité ("..."~N) et le hash déterministe', () => {
    const wildcardTrace = evaluateCollectionRules(
      { title: 'Plan d’investissement industriel', content: 'Nouvelle réglementation européenne.' },
      { query: 'invest* AND réglement*' },
    );
    expect(wildcardTrace.decision).toBe('KEEP');

    const proxOk = evaluateCollectionRules(
      { title: 'IA', content: 'Les outils de veille très avancée et stratégique dominent le marché.' },
      { query: '"veille stratégique"~3' },
    );
    expect(proxOk.decision).toBe('KEEP');

    const proxFar = evaluateCollectionRules(
      { title: 'IA', content: 'La veille est un processus long qui devient un enjeu vraiment très stratégique.' },
      { query: '"veille stratégique"~2' },
    );
    expect(proxFar.decision).toBe('REJECT');

    const rssWarn = adaptQueryForConnector({ query: 'invest* AND "veille stratégique"~3' }, 'RSS');
    expect(rssWarn.warnings.some((w) => w.includes('jokers'))).toBe(true);

    const h1 = computeRulesHash({ query: 'IA AND Europe', required: ['ia', 'tunisie'] });
    const h2 = computeRulesHash({ query: 'IA AND Europe', required: ['Tunisie', 'IA'] });
    expect(h1).toBe(h2);
  });

  it('préserve la portée logique des termes négatifs dans AND et OR', () => {
    const item = { title: 'IA et emploi', content: 'Analyse stratégique' };

    expect(evaluateCollectionRules(item, { query: 'IA OR -emploi' }).decision).toBe('KEEP');
    expect(evaluateCollectionRules(item, { query: 'IA AND -emploi' }).decision).toBe('REJECT');
    expect(evaluateCollectionRules(item, { query: 'NOT (IA OR emploi)' }).decision).toBe('REJECT');
  });

  it('préserve la portée logique des opérateurs site: / -site: dans AND, OR et NOT', () => {
    const reuters = { title: 'IA industrielle', content: 'Rapport complet', url: 'https://www.reuters.com/tech/ia' };
    const afp = { title: 'IA industrielle', content: 'Rapport complet', url: 'https://www.afp.com/tech/ia' };
    const spam = { title: 'IA industrielle', content: 'Rapport complet', url: 'https://spam.example/ia' };

    expect(evaluateCollectionRules(reuters, { query: 'site:reuters.com AND IA' }).decision).toBe('KEEP');
    expect(evaluateCollectionRules(afp, { query: 'site:reuters.com AND IA' }).decision).toBe('REJECT');
    expect(evaluateCollectionRules(afp, { query: '(site:reuters.com OR site:afp.com) AND IA' }).decision).toBe('KEEP');
    expect(evaluateCollectionRules(spam, { query: '(site:reuters.com OR site:afp.com) AND IA' }).decision).toBe('REJECT');
    expect(evaluateCollectionRules(spam, { query: 'IA AND -site:spam.example' }).decision).toBe('REJECT');
    expect(evaluateCollectionRules(reuters, { query: 'IA AND -site:spam.example' }).decision).toBe('KEEP');
    expect(evaluateCollectionRules(spam, { query: 'IA AND NOT site:spam.example' }).decision).toBe('REJECT');
    expect(evaluateCollectionRules(reuters, { query: 'IA AND NOT site:spam.example' }).decision).toBe('KEEP');
  });

  it('gère les exclusions contextuelles intelligentes (contextTerms / unlessContext)', () => {
    const rules = {
      exclusions: [
        {
          term: 'emploi',
          severity: 'CONTEXTUAL' as const,
          contextTerms: ['cdi', 'recrutement', 'candidature'],
          unlessContext: ['rapport stratégique', 'analyse sectorielle'],
        },
      ],
    };

    const strategic = evaluateCollectionRules(
      { title: 'Emploi dans la tech', content: 'Rapport stratégique sur l’emploi et le recrutement.' },
      rules,
    );
    expect(strategic.decision).toBe('KEEP');
    expect(strategic.rulesTriggered).toContain('EXCLUSION_CONTEXTUAL_SUPPRESSED');
    expect(strategic.suppressedExclusions[0]?.term).toBe('emploi');

    const neutral = evaluateCollectionRules(
      { title: 'Dynamique emploi', content: 'Création nette d’emploi dans le solaire.' },
      rules,
    );
    expect(neutral.decision).toBe('KEEP');
    expect(neutral.rulesTriggered).toContain('EXCLUSION_CONTEXTUAL_IGNORED');

    const jobAd = evaluateCollectionRules(
      { title: 'Offre emploi CDI', content: 'Envoyez votre candidature.' },
      rules,
    );
    expect(jobAd.decision).toBe('REVIEW');
    expect(jobAd.rulesTriggered).toContain('EXCLUSION_CONTEXTUAL');
  });

  it('supporte exactPhrases, contextLogic, enabledGroups et filtres auteur/éditeur/géo', () => {
    const disabled = evaluateCollectionRules(
      { title: 'Sans mot obligatoire', content: 'Autre sujet' },
      { required: ['indispensable'], enabledGroups: { required: false } },
    );
    expect(disabled.decision).toBe('KEEP');

    const disabledContext = evaluateCollectionRules(
      { title: 'Sujet sans contexte', content: 'Texte quelconque' },
      { context: ['Tunisie'], contextLogic: 'AND', enabledGroups: { context: false } },
    );
    expect(disabledContext.decision).toBe('KEEP');

    const disabledExactPhrase = evaluateCollectionRules(
      { title: 'Sujet sans expression exacte', content: 'Texte quelconque' },
      { exactPhrases: ['veille stratégique'], enabledGroups: { exactPhrases: false } },
    );
    expect(disabledExactPhrase.decision).toBe('KEEP');

    const exactFail = evaluateCollectionRules(
      { title: 'Transition énergétique', content: 'En Tunisie' },
      { exactPhrases: ['énergie renouvelable'], exactPhrasesLogic: 'OR' },
    );
    expect(exactFail.decision).toBe('REJECT');

    const ctxAndPartial = evaluateCollectionRules(
      { title: 'Marché solaire', content: 'Analyse en Tunisie' },
      { context: ['Tunisie', 'Europe'], contextLogic: 'AND' },
    );
    expect(ctxAndPartial.decision).toBe('REVIEW');
    expect(ctxAndPartial.rulesTriggered).toContain('CONTEXT_PARTIAL');

    const metaTrace = evaluateCollectionRules(
      {
        title: 'Rapport annuel',
        content: 'Croissance au Maghreb',
        author: 'Alice Martin',
        publisher: 'Reuters',
        geography: 'Tunisie',
      },
      { authors: ['alice'], publishers: ['reuters'], geographies: ['tunisie'] },
    );
    expect(metaTrace.decision).toBe('KEEP');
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
    expect(api.nativeQuerySupported).toBe(false);
    expect(api.appliedNativeQuery).toBeNull();
    expect(api.postFilterRequired).toBe(true);
    expect(api.warnings.join(' ')).toContain('non déclarées');
  });

  it('n’interprète pas partiellement une requête mal formée et l’envoie en revue', () => {
    const trace = evaluateCollectionRules(
      { title: 'IA et énergie', content: 'Analyse du marché énergétique.' },
      { query: 'IA AND (' },
    );
    expect(trace.decision).toBe('REVIEW');
    expect(trace.rulesTriggered).toContain('ADVANCED_QUERY_INVALID');
    expect(trace.reasons.join(' ')).toContain('n’est pas refermée');

    const parsedQuote = parseAdvancedQuery('"énergie solaire');
    expect(parsedQuote.syntaxErrors).toContain(
      'Une expression exacte contient un guillemet non fermé.',
    );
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
