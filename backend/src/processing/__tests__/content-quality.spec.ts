import {
  assessContentQuality,
  CONTENT_QUALITY_THRESHOLDS,
} from '../content-quality';

/**
 * T-4.4 — classification des contenus vides/incomplets.
 * Aucune I/O : la fonction est pure et déterministe.
 */
describe('T-4.4 — assessContentQuality', () => {
  it('classe un document sans titre ni corps comme EMPTY', () => {
    const result = assessContentQuality({ title: null, body: '   ' });
    expect(result.status).toBe('EMPTY');
    expect(result.excludedFromQualification).toBe(true);
    expect(result.reasons).toContain('no_title_no_body');
  });

  it('classe un titre sans corps comme TITLE_ONLY', () => {
    const result = assessContentQuality({
      title: 'Un titre de brève suffisamment long',
      body: '',
    });
    expect(result.status).toBe('TITLE_ONLY');
    expect(result.excludedFromQualification).toBe(true);
  });

  it('classe un corps identique au titre comme TITLE_ONLY', () => {
    const title = 'Un titre de brève suffisamment long';
    const result = assessContentQuality({ title, body: title });
    expect(result.status).toBe('TITLE_ONLY');
    expect(result.reasons).toContain('title_repeated_as_body');
  });

  it('classe un corps de moins de 40 caractères comme TOO_SHORT', () => {
    const result = assessContentQuality({
      title: 'Brève',
      body: 'Un texte vraiment trop court.',
    });
    expect(result.status).toBe('TOO_SHORT');
    expect(result.excludedFromQualification).toBe(true);
  });

  it('conserve une brève de 63 caractères mais la signale comme courte', () => {
    // Cas réel du test d’intégration T-5.11 : ne doit pas être écarté.
    const body =
      'Un groupe hôtelier annonce une acquisition majeure en Tunisie.';
    const result = assessContentQuality({
      title: 'Stratégie d’acquisition dans le tourisme',
      body,
    });
    expect(result.status).toBe('OK');
    expect(result.excludedFromQualification).toBe(false);
    expect(result.reasons).toContain('below_recommended_chars');
    expect(result.metrics.belowRecommendedChars).toBe(true);
  });

  it('ne signale pas un contenu au-delà du seuil recommandé', () => {
    const body = 'Un article complet. '.repeat(20);
    const result = assessContentQuality({ title: 'Article', body });
    expect(result.status).toBe('OK');
    expect(result.reasons).toEqual([]);
    expect(result.metrics.belowRecommendedChars).toBe(false);
  });

  it('classe une page de consentement/navigation comme BOILERPLATE', () => {
    const body =
      'Nous utilisons des cookies. Acceptez les cookies pour continuer. ' +
      'Abonnez-vous à notre newsletter. Mentions légales. Suivez-nous.';
    const result = assessContentQuality({
      title: 'Accueil',
      body,
    });
    expect(result.status).toBe('BOILERPLATE');
    expect(result.excludedFromQualification).toBe(true);
  });

  it('ne classe pas BOILERPLATE un article qui mentionne un seul marqueur', () => {
    const body =
      'Notre enquête revient sur la politique de cookies des plateformes. ' +
      'Elle détaille les pratiques des acteurs et les recours possibles.';
    const result = assessContentQuality({ title: 'Enquête', body });
    expect(result.status).toBe('OK');
  });

  it('classe un menu de navigation comme BOILERPLATE', () => {
    const body =
      'Accueil | Actualités | Économie | Politique | Sport | Culture | ' +
      'Voyage | Technologies | Contact | Newsletter';
    const result = assessContentQuality({ title: 'Menu', body });
    expect(result.status).toBe('BOILERPLATE');
    expect(result.reasons).toContain('navigation_menu');
  });

  it('classe une page d’erreur courte comme EXTRACTION_FAILED', () => {
    const result = assessContentQuality({
      title: 'Erreur',
      body: 'Enable JavaScript and cookies to continue. Access denied.',
    });
    expect(result.status).toBe('EXTRACTION_FAILED');
    expect(result.excludedFromQualification).toBe(true);
  });

  it('ne classe pas EXTRACTION_FAILED un long article qui parle du 404', () => {
    const body =
      'Comment diagnostiquer une page 404 not found sans casser le référencement. ' +
      'Ce guide explique les causes, les journaux serveur et les corrections. '.repeat(
        5,
      );
    const result = assessContentQuality({ title: 'Guide 404', body });
    expect(result.status).toBe('OK');
  });

  it('n’exploite jamais un fichier sans extraction enregistrée', () => {
    // Défaut corrigé à l’étape 3 : un fichier attaché n’est pas un contenu.
    const result = assessContentQuality({
      title: 'Rapport annuel',
      body: '',
      hasFile: true,
    });
    expect(result.status).toBe('EXTRACTION_MISSING');
    expect(result.excludedFromQualification).toBe(true);
  });

  it('accepte un PDF dont l’extraction a produit du texte', () => {
    const result = assessContentQuality({
      title: 'Rapport annuel',
      body: 'Le chiffre d’affaires progresse de douze pour cent sur le semestre.',
      hasFile: true,
      pdf: { status: 'DONE', totalPages: 3, totalCharacters: 60 },
    });
    expect(result.status).toBe('OK');
    expect(result.excludedFromQualification).toBe(false);
  });

  it('exclut un PDF sans couche texte et signale l’OCR', () => {
    const result = assessContentQuality({
      title: 'Scan',
      body: '',
      hasFile: true,
      pdf: { status: 'SKIPPED', reason: 'no_text_layer', ocrRequired: true },
    });
    expect(result.status).toBe('NO_TEXT_LAYER');
    expect(result.excludedFromQualification).toBe(true);
  });

  it('exclut un PDF protégé par un mot de passe', () => {
    const result = assessContentQuality({
      title: 'Protégé',
      body: '',
      hasFile: true,
      pdf: { status: 'SKIPPED', reason: 'password_protected' },
    });
    expect(result.status).toBe('PDF_LIMIT');
    expect(result.excludedFromQualification).toBe(true);
  });

  it('exclut un PDF corrompu', () => {
    const result = assessContentQuality({
      title: 'Corrompu',
      body: '',
      hasFile: true,
      pdf: { status: 'FAILED', reason: 'corrupt' },
    });
    expect(result.status).toBe('EXTRACTION_FAILED');
    expect(result.excludedFromQualification).toBe(true);
  });

  it('exclut un PDF trop volumineux', () => {
    const result = assessContentQuality({
      title: 'Énorme',
      body: '',
      hasFile: true,
      pdf: { status: 'SKIPPED', reason: 'too_large' },
    });
    expect(result.status).toBe('PDF_LIMIT');
    expect(result.excludedFromQualification).toBe(true);
  });

  it('exclut un PDF dont l’extraction est vide malgré un statut réussi', () => {
    const result = assessContentQuality({
      title: 'Vide',
      body: '   ',
      hasFile: true,
      pdf: { status: 'DONE' },
    });
    expect(result.status).toBe('NO_TEXT_LAYER');
    expect(result.excludedFromQualification).toBe(true);
  });

  it('expose des seuils documentés et cohérents', () => {
    expect(CONTENT_QUALITY_THRESHOLDS.minContentChars).toBeLessThan(
      CONTENT_QUALITY_THRESHOLDS.recommendedContentChars,
    );
    expect(CONTENT_QUALITY_THRESHOLDS.emptyBodyChars).toBeLessThan(
      CONTENT_QUALITY_THRESHOLDS.titleOnlyBodyChars,
    );
  });
});
