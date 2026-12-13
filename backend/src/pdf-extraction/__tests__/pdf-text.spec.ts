import {
  PDF_PAGE_SEPARATOR,
  buildPdfText,
  normalizePageText,
  rangesMatchText,
} from '../pdf-text';

/**
 * Assemblage du texte et calcul des offsets (logique pure).
 *
 * Un offset faux rendrait toute preuve inutilisable : ces tests vérifient que
 * `text.slice(start, end)` correspond exactement à la page annoncée.
 */
describe('pdf-text — assemblage et offsets', () => {
  it('normalise sans perdre de contenu', () => {
    expect(normalizePageText('  Ligne  un \r\n\tLigne deux\u0000  ')).toBe(
      'Ligne un\nLigne deux',
    );
    expect(normalizePageText('a\n\n\n\nb')).toBe('a\n\nb');
    expect(normalizePageText(null)).toBe('');
    expect(normalizePageText(undefined)).toBe('');
  });

  it('est idempotente : le nettoyage du pipeline ne déplace pas les offsets', () => {
    const once = normalizePageText('Titre\r\n\r\n\r\nCorps   du   texte');
    expect(normalizePageText(once)).toBe(once);
  });

  it('assemble les pages avec un séparateur unique', () => {
    const built = buildPdfText(
      [
        { n: 1, text: 'Première page' },
        { n: 2, text: 'Deuxième page' },
      ],
      { maxCharsPerPage: 1000, maxChars: 10_000 },
    );

    expect(built.text).toBe(`Première page${PDF_PAGE_SEPARATOR}Deuxième page`);
    expect(built.pages).toEqual([
      { n: 1, start: 0, end: 13, chars: 13, empty: false },
      { n: 2, start: 15, end: 28, chars: 13, empty: false },
    ]);
    expect(rangesMatchText(built.text, built.pages)).toBe(true);
  });

  it('les offsets correspondent exactement au texte renvoyé', () => {
    const built = buildPdfText(
      [
        { n: 1, text: 'Alpha' },
        { n: 2, text: '' },
        { n: 3, text: 'Gamma delta' },
      ],
      { maxCharsPerPage: 1000, maxChars: 10_000 },
    );

    expect(built.text.slice(built.pages[0].start, built.pages[0].end)).toBe('Alpha');
    expect(built.text.slice(built.pages[2].start, built.pages[2].end)).toBe('Gamma delta');
    expect(rangesMatchText(built.text, built.pages)).toBe(true);
  });

  it('signale les pages vides sans inventer de numéro', () => {
    const built = buildPdfText(
      [
        { n: 1, text: 'Texte' },
        { n: 2, text: '   \n  ' },
        { n: 3, text: 'Suite' },
      ],
      { maxCharsPerPage: 1000, maxChars: 10_000 },
    );

    expect(built.emptyPages).toEqual([2]);
    expect(built.pages[1]).toMatchObject({ n: 2, chars: 0, empty: true });
    expect(built.pages[1].start).toBe(built.pages[1].end);
  });

  it('tronque par page quand la limite est atteinte', () => {
    const built = buildPdfText([{ n: 1, text: 'abcdefghij' }], {
      maxCharsPerPage: 4,
      maxChars: 1000,
    });

    expect(built.text).toBe('abcd');
    expect(built.truncated).toBe(true);
    expect(built.pages[0]).toMatchObject({ chars: 4, start: 0, end: 4 });
  });

  it('tronque globalement sans casser les offsets', () => {
    const built = buildPdfText(
      [
        { n: 1, text: 'aaaa' },
        { n: 2, text: 'bbbb' },
        { n: 3, text: 'cccc' },
      ],
      { maxCharsPerPage: 100, maxChars: 12 },
    );

    expect(built.text.length).toBeLessThanOrEqual(12);
    expect(built.truncated).toBe(true);
    expect(rangesMatchText(built.text, built.pages)).toBe(true);
  });

  it('n’ajoute pas de séparateur orphelin quand la place manque', () => {
    const built = buildPdfText(
      [
        { n: 1, text: 'aaaa' },
        { n: 2, text: 'bbbb' },
      ],
      { maxCharsPerPage: 100, maxChars: 5 },
    );

    expect(built.text).toBe('aaaa');
    expect(built.pages[1]).toMatchObject({ start: 4, end: 4, chars: 0 });
    expect(rangesMatchText(built.text, built.pages)).toBe(true);
  });

  it('détecte un décalage d’offset volontairement faux', () => {
    const built = buildPdfText([{ n: 1, text: 'abc' }], {
      maxCharsPerPage: 100,
      maxChars: 100,
    });
    const corrupted = [{ ...built.pages[0], start: 1, end: 4 }];

    expect(rangesMatchText(built.text, corrupted)).toBe(false);
  });
});
