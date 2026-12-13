import { detectAdvertisement } from '../advertisement';

/**
 * T-6.2 — détection publicitaire conservatrice.
 * Aucune suppression : seulement un motif de bruit mesurable.
 */
describe('T-6.2 — detectAdvertisement', () => {
  it('détecte un contenu explicitement sponsorisé', () => {
    const result = detectAdvertisement(
      'Contenu sponsorisé : les nouvelles offres',
      'Découvrez notre partenaire.',
    );
    expect(result.isAdvertisement).toBe(true);
    expect(result.matches).toContain('contenu_sponsorise');
  });

  it('détecte un publireportage', () => {
    expect(detectAdvertisement('Publireportage', 'Un dossier spécial.').isAdvertisement).toBe(
      true,
    );
  });

  it('détecte une offre d’emploi', () => {
    expect(
      detectAdvertisement(
        'Nous recrutons un responsable marketing',
        'Rejoignez notre équipe.',
      ).isAdvertisement,
    ).toBe(true);
  });

  it('ne classe pas une mention isolée de publicité comme une publicité', () => {
    const result = detectAdvertisement(
      'Le marché de la publicité numérique ralentit',
      'Les annonceurs réduisent leurs budgets et les plateformes adaptent leur modèle.',
    );
    expect(result.isAdvertisement).toBe(false);
    expect(result.matches).toEqual([]);
  });

  it('classe une promotion avec appel à l’action', () => {
    const result = detectAdvertisement(
      'Offre spéciale',
      'Profitez de nos promotions et cliquez ici pour réserver.',
    );
    expect(result.isAdvertisement).toBe(true);
  });

  it('ne classe pas deux marqueurs faibles sans appel à l’action', () => {
    const result = detectAdvertisement(
      'Publicité et promotions',
      'Une analyse des stratégies commerciales des enseignes.',
    );
    expect(result.isAdvertisement).toBe(false);
  });
});
