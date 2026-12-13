import {
  DocumentParagraph,
  MAX_PARAGRAPHS,
  MAX_PARAGRAPH_CHARS,
  PARAGRAPH_SEGMENTATION_VERSION,
  getDocumentParagraphs,
  hashDocumentText,
  isParagraphIndex,
  locateQuoteInParagraphs,
  readParagraphIndex,
  segmentParagraphs,
} from '../paragraph-index';

/**
 * T-5.10 — segmentation par paragraphe et localisation de citation.
 *
 * Aucune base, aucun LLM : ces tests verrouillent le contrat des offsets
 * (`content.slice(charStart, charEnd)` doit restituer le paragraphe) et le
 * garde-fou anti-hallucination (une citation inventée n'obtient aucun
 * paragraphe).
 */

const DOC = [
  "Le marché tunisien de l'énergie solaire progresse de 12 % sur un an.",
  'Les opérateurs se préparent à de nouvelles règles de raccordement.',
  "Un troisième paragraphe évoque l'ouverture du capital aux investisseurs.",
].join('\n\n');

describe('T-5.10 — segmentParagraphs', () => {
  it('produit des offsets absolus qui restituent exactement le texte', () => {
    const index = segmentParagraphs(DOC);

    expect(index).not.toBeNull();
    expect(index!.version).toBe(PARAGRAPH_SEGMENTATION_VERSION);
    expect(index!.sourceCharCount).toBe(DOC.length);
    expect(index!.sourceHash).toBe(hashDocumentText(DOC));
    expect(index!.paragraphs).toHaveLength(3);

    index!.paragraphs.forEach((paragraph, position) => {
      expect(paragraph.index).toBe(position);
      expect(DOC.slice(paragraph.charStart, paragraph.charEnd)).toBe(
        DOC.split('\n\n')[position],
      );
      expect(paragraph.charStart).toBeGreaterThanOrEqual(0);
      expect(paragraph.charEnd).toBeGreaterThan(paragraph.charStart);
      expect(paragraph.charEnd).toBeLessThanOrEqual(DOC.length);
      expect(paragraph.pageNumber).toBeNull();
    });
  });

  it('ne produit ni chevauchement ni ordre incohérent', () => {
    const index = segmentParagraphs(DOC)!;
    for (let i = 1; i < index.paragraphs.length; i++) {
      expect(index.paragraphs[i].charStart).toBeGreaterThanOrEqual(
        index.paragraphs[i - 1].charEnd,
      );
    }
  });

  it('segmente aussi un texte à retours à la ligne simples (RSS)', () => {
    const text = 'Premier paragraphe du flux RSS.\nSecond paragraphe du flux.';
    const index = segmentParagraphs(text);

    expect(index!.paragraphs).toHaveLength(2);
    expect(text.slice(index!.paragraphs[0].charStart, index!.paragraphs[0].charEnd))
      .toBe('Premier paragraphe du flux RSS.');
    expect(text.slice(index!.paragraphs[1].charStart, index!.paragraphs[1].charEnd))
      .toBe('Second paragraphe du flux.');
  });

  it('sous-découpe un bloc trop long sans supprimer de contenu', () => {
    const text = `${'mot '.repeat(1200).trim()}.`;
    expect(text.length).toBeGreaterThan(MAX_PARAGRAPH_CHARS);

    const index = segmentParagraphs(text)!;
    expect(index.paragraphs.length).toBeGreaterThan(1);
    for (const paragraph of index.paragraphs) {
      expect(paragraph.charEnd - paragraph.charStart).toBeLessThanOrEqual(
        MAX_PARAGRAPH_CHARS,
      );
      expect(text.slice(paragraph.charStart, paragraph.charEnd).length).toBe(
        paragraph.charEnd - paragraph.charStart,
      );
    }
    // Tout le contenu non blanc est couvert par au moins un paragraphe.
    const covered = index.paragraphs
      .map((paragraph) => text.slice(paragraph.charStart, paragraph.charEnd))
      .join(' ');
    expect(covered.replace(/\s+/g, ' ')).toBe(text.replace(/\s+/g, ' '));
  });

  it('borne le nombre de paragraphes', () => {
    const text = Array.from({ length: 5 }, (_, i) => `Bloc ${i}.`).join('\n\n');
    const index = segmentParagraphs(text, { maxParagraphs: 2 });
    expect(index!.paragraphs).toHaveLength(2);
  });

  it('renvoie null pour un texte vide (aucun paragraphe inventé)', () => {
    expect(segmentParagraphs('')).toBeNull();
    expect(segmentParagraphs('   \n\n  ')).toBeNull();
  });

  it('ne dépasse jamais la constante MAX_PARAGRAPHS', () => {
    const text = Array.from({ length: MAX_PARAGRAPHS + 50 }, (_, i) =>
      `Bloc ${i}.`,
    ).join('\n\n');
    const index = segmentParagraphs(text)!;
    expect(index.paragraphs).toHaveLength(MAX_PARAGRAPHS);
  });
});

describe('T-5.10 — lecture défensive de l’index stocké', () => {
  const valid = segmentParagraphs(DOC)!;

  it('accepte un index conforme', () => {
    expect(isParagraphIndex(valid)).toBe(true);
    expect(readParagraphIndex({ paragraphs: valid })).toEqual(valid);
  });

  it('rejette les formes invalides sans lever', () => {
    expect(isParagraphIndex(null)).toBe(false);
    expect(isParagraphIndex({})).toBe(false);
    expect(isParagraphIndex({ ...valid, version: 999 })).toBe(false);
    expect(isParagraphIndex({ ...valid, sourceHash: 'abc' })).toBe(false);

    const [first, second] = valid.paragraphs;
    const overlap = {
      ...valid,
      paragraphs: [
        first,
        { ...second, charStart: first.charEnd - 1 },
      ] as DocumentParagraph[],
    };
    expect(isParagraphIndex(overlap)).toBe(false);

    const outOfBounds = {
      ...valid,
      paragraphs: [{ ...first, charEnd: valid.sourceCharCount + 1 }],
    };
    expect(isParagraphIndex(outOfBounds)).toBe(false);

    const wrongIndex = {
      ...valid,
      paragraphs: [{ ...first, index: 7 }],
    };
    expect(isParagraphIndex(wrongIndex)).toBe(false);

    const badPage = {
      ...valid,
      paragraphs: [{ ...first, pageNumber: 0 }],
    };
    expect(isParagraphIndex(badPage)).toBe(false);

    expect(readParagraphIndex({ paragraphs: { nope: true } })).toBeNull();
    expect(readParagraphIndex(null)).toBeNull();
  });
});

describe('T-5.10 — getDocumentParagraphs (documents existants)', () => {
  it('réutilise un index stocké cohérent (aucun recalcul)', () => {
    const stored = segmentParagraphs(DOC)!;
    const result = getDocumentParagraphs(DOC, { paragraphs: stored });

    expect(result).toEqual({ index: stored, computed: false, stale: false });
  });

  it('recalcule un index stocké périmé (contenu modifié) et le signale', () => {
    const stored = segmentParagraphs(DOC)!;
    const changed = `${DOC}\n\nParagraphe ajouté après indexation.`;
    const result = getDocumentParagraphs(changed, { paragraphs: stored });

    expect(result.computed).toBe(true);
    expect(result.stale).toBe(true);
    expect(result.index!.sourceHash).toBe(hashDocumentText(changed));
    expect(result.index!.paragraphs).toHaveLength(4);
  });

  it('recalcule à la volée pour un document déjà traité sans index', () => {
    const result = getDocumentParagraphs(DOC, null);

    expect(result.computed).toBe(true);
    expect(result.stale).toBe(false);
    expect(result.index!.paragraphs).toHaveLength(3);
  });

  it('tolère un contenu nul sans inventer de paragraphe', () => {
    const result = getDocumentParagraphs(null, undefined);
    expect(result).toEqual({ index: null, computed: true, stale: false });
  });
});

describe('T-5.10 — locateQuoteInParagraphs', () => {
  const index = segmentParagraphs(DOC)!;

  it('rattache une citation exacte au bon paragraphe et aux bons offsets', () => {
    const location = locateQuoteInParagraphs(
      DOC,
      "progresse de 12 % sur un an",
      index.paragraphs,
    );

    expect(location).not.toBeNull();
    expect(location!.paragraphIndex).toBe(0);
    expect(location!.spansParagraphs).toBe(false);
    expect(location!.pageNumber).toBeNull();
    expect(DOC.slice(location!.charStart, location!.charEnd)).toBe(
      "progresse de 12 % sur un an",
    );
  });

  it('retrouve une citation du second paragraphe', () => {
    const location = locateQuoteInParagraphs(
      DOC,
      'nouvelles règles de raccordement',
      index.paragraphs,
    );
    expect(location!.paragraphIndex).toBe(1);
  });

  it('gère les apostrophes typographiques (normalisation 1→1)', () => {
    const text = 'Le marché de l’énergie solaire connaît une forte hausse.';
    const paragraphs = segmentParagraphs(text)!.paragraphs;
    const location = locateQuoteInParagraphs(
      text,
      "marché de l'énergie solaire",
      paragraphs,
    );

    expect(location).not.toBeNull();
    expect(text.slice(location!.charStart, location!.charEnd)).toBe(
      'marché de l’énergie solaire',
    );
  });

  it('refuse une citation inventée ou reformulée (aucun paragraphe)', () => {
    expect(
      locateQuoteInParagraphs(
        DOC,
        'le marché solaire explose de 40 % cette année',
        index.paragraphs,
      ),
    ).toBeNull();
  });

  it('refuse une citation trop courte pour être vérifiable', () => {
    expect(locateQuoteInParagraphs(DOC, 'solaire', index.paragraphs)).toBeNull();
  });

  it('signale une citation qui traverse deux paragraphes', () => {
    const location = locateQuoteInParagraphs(
      DOC,
      "progresse de 12 % sur un an.\n\nLes opérateurs se préparent",
      index.paragraphs,
    );

    expect(location).not.toBeNull();
    expect(location!.paragraphIndex).toBe(0);
    expect(location!.spansParagraphs).toBe(true);
  });

  it('renvoie null pour un contenu ou un index vide', () => {
    expect(locateQuoteInParagraphs('', 'une citation quelconque', [])).toBeNull();
    expect(locateQuoteInParagraphs(DOC, 'une citation quelconque', [])).toBeNull();
  });
});
