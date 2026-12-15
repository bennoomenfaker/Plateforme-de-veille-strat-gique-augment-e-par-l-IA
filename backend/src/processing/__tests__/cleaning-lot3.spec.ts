import { CLEANING_VERSION, cleanContent, cleanPlainText } from '../cleaning';

describe('Lot 3 — nettoyage versionné et traçable', () => {
  it('nettoie le HTML en préservant les frontières de blocs et les compteurs', () => {
    const html =
      '<html><body><nav>Menu</nav><p>Premier paragraphe.</p>'
      + '<p>Deuxième paragraphe avec <strong>du gras</strong>.</p>'
      + '<script>alert(1)</script></body></html>';
    const cleaned = cleanContent(html);

    expect(cleaned.kind).toBe('html');
    expect(cleaned.version).toBe(CLEANING_VERSION);
    expect(cleaned.text).toContain('Premier paragraphe.');
    expect(cleaned.text).toContain('Deuxième paragraphe avec du gras.');
    expect(cleaned.text).not.toContain('Menu');
    expect(cleaned.text).not.toContain('alert');
    expect(cleaned.text).toMatch(/Premier paragraphe\.\n\nDeuxième/);
    expect(cleaned.metrics.inputChars).toBe(html.length);
    expect(cleaned.metrics.outputChars).toBe(cleaned.text.length);
    expect(cleaned.metrics.removedChars).toBeGreaterThan(0);
    expect(cleaned.metrics.blocks).toBe(2);
  });

  it('préserve les offsets de paragraphes d’un texte déjà propre', () => {
    const plain = 'Ligne une.\n\nLigne deux.\n\nLigne trois.';
    const cleaned = cleanContent(plain);
    expect(cleaned.kind).toBe('text');
    expect(cleaned.text).toBe(plain);
    expect(cleaned.metrics.removedChars).toBe(0);
    expect(cleaned.text.indexOf('Ligne deux.')).toBe(
      plain.indexOf('Ligne deux.'),
    );
  });

  it('ne transforme pas un texte contenant < ou & comme du HTML', () => {
    const plain = 'Comparaison a < b et R&D : texte conservé.';
    expect(cleanPlainText(plain)).toBe(plain);
  });

  it('est idempotent sur un contenu déjà nettoyé', () => {
    const html = '<p>Un contenu suffisant.</p><p>Second bloc.</p>';
    const first = cleanContent(html);
    const second = cleanContent(first.text);
    expect(second.text).toBe(first.text);
  });
});
