import {
  LANGUAGE_DETECTION_VERSION,
  detectLanguage,
  detectLanguageDetailed,
} from '../language';

describe('Lot 3 — détection de langue déterministe', () => {
  it('détecte le français avec version et confiance', () => {
    const result = detectLanguageDetailed(
      "Le gouvernement a annoncé une nouvelle politique pour les entreprises dans le secteur du tourisme. "
        + "Cette décision est prise avec les partenaires et sera appliquée dans les prochains mois.",
    );
    expect(result.language).toBe('fr');
    expect(result.confidence).toBeGreaterThan(0);
    expect(result.version).toBe(LANGUAGE_DETECTION_VERSION);
    expect(result.scores.fr).toBeGreaterThan(result.scores.en);
  });

  it('détecte l’anglais', () => {
    const text =
      'The company announced a new investment in the tourism sector and will open '
      + 'several hotels in the region. This project is part of a broader strategy '
      + 'with local partners.';
    expect(detectLanguage(text)).toBe('en');
  });

  it('détecte l’arabe même sur un texte court', () => {
    expect(detectLanguage('تقرير استراتيجي حول السياحة')).toBe('ar');
  });

  it('retourne und pour un texte vide, trop court ou ambigu', () => {
    expect(detectLanguage('')).toBe('und');
    expect(detectLanguage('accord signé')).toBe('und');
    expect(detectLanguage('OK')).toBe('und');
  });

  it('est déterministe pour un même texte', () => {
    const text =
      'La stratégie nationale prévoit des investissements dans les énergies renouvelables.';
    expect(detectLanguageDetailed(text)).toEqual(detectLanguageDetailed(text));
  });
});
