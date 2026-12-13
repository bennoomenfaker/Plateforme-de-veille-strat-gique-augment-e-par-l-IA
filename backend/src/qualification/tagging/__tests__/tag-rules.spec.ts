import {
  TagDimension,
  TagSource,
  TagTargetType,
} from '../../../../generated/prisma';
import {
  normalizeTagValue,
  resolveTagDefinition,
  validateEvidenceOffsets,
  validateTagProposal,
  type ProjectTagDefinitionLike,
} from '../tag-rules';

const definitions: ProjectTagDefinitionLike[] = [
  {
    projectId: 'p1',
    dimension: TagDimension.THEME,
    value: 'CONCURRENCE',
    normalizedValue: 'concurrence',
    aliases: ['Concurrence marché', 'Competition'],
    isActive: true,
  },
  {
    projectId: 'p1',
    dimension: TagDimension.REVIEW_STATUS,
    value: 'A_CONFIRMER',
    normalizedValue: 'a confirmer',
    aliases: ['À confirmer'],
    isActive: true,
  },
  {
    projectId: 'p2',
    dimension: TagDimension.THEME,
    value: 'REGLEMENTATION',
    normalizedValue: 'reglementation',
    aliases: [],
    isActive: true,
  },
  {
    projectId: 'p1',
    dimension: TagDimension.THEME,
    value: 'OBSOLETE',
    normalizedValue: 'obsolete',
    aliases: [],
    isActive: false,
  },
];

describe('normalizeTagValue', () => {
  it('minuscule, enlève les accents et normalise les séparateurs', () => {
    expect(normalizeTagValue('  À_CONFIRMER  ')).toBe('a confirmer');
    expect(normalizeTagValue('Réglementation-Énergie')).toBe(
      'reglementation energie',
    );
    expect(normalizeTagValue('A   CONFIRMER')).toBe('a confirmer');
  });

  it('retourne une chaîne vide pour une valeur absente', () => {
    expect(normalizeTagValue(null)).toBe('');
    expect(normalizeTagValue(undefined)).toBe('');
  });
});

describe('resolveTagDefinition', () => {
  it('résout une valeur canonique', () => {
    expect(
      resolveTagDefinition(definitions, 'p1', TagDimension.THEME, 'concurrence')
        ?.value,
    ).toBe('CONCURRENCE');
  });

  it('résout un alias vers la valeur canonique', () => {
    expect(
      resolveTagDefinition(definitions, 'p1', TagDimension.THEME, 'Compétition')
        ?.value,
    ).toBe('CONCURRENCE');
  });

  it('ignore une définition d’un autre projet (isolation)', () => {
    expect(
      resolveTagDefinition(
        definitions,
        'p1',
        TagDimension.THEME,
        'REGLEMENTATION',
      ),
    ).toBeNull();
    expect(
      resolveTagDefinition(
        definitions,
        'p2',
        TagDimension.THEME,
        'REGLEMENTATION',
      )?.value,
    ).toBe('REGLEMENTATION');
  });

  it('ignore une définition d’une autre dimension', () => {
    expect(
      resolveTagDefinition(
        definitions,
        'p1',
        TagDimension.NATURE,
        'CONCURRENCE',
      ),
    ).toBeNull();
  });

  it('ignore une définition inactive', () => {
    expect(
      resolveTagDefinition(definitions, 'p1', TagDimension.THEME, 'OBSOLETE'),
    ).toBeNull();
  });

  it('retourne null pour une valeur inconnue', () => {
    expect(
      resolveTagDefinition(definitions, 'p1', TagDimension.THEME, 'INCONNU'),
    ).toBeNull();
  });
});

describe('validateTagProposal — règles générales', () => {
  it('accepte une étiquette simple', () => {
    const result = validateTagProposal({
      dimension: TagDimension.NATURE,
      tagValue: 'INFORMATION',
      confidence: 0.8,
      source: TagSource.LLM,
    });
    expect(result.valid).toBe(true);
    expect(result.issues).toHaveLength(0);
    expect(result.normalizedValue).toBe('information');
  });

  it('refuse une valeur vide', () => {
    const result = validateTagProposal({
      dimension: TagDimension.NATURE,
      tagValue: '   ',
    });
    expect(result.valid).toBe(false);
    expect(result.issues.map((i) => i.code)).toContain('TAG_VALUE_EMPTY');
  });

  it('refuse une dimension inconnue', () => {
    const result = validateTagProposal({
      dimension: 'INCONNUE' as TagDimension,
      tagValue: 'X',
    });
    expect(result.issues.map((i) => i.code)).toContain('DIMENSION_INVALID');
  });

  it.each([-0.1, 1.1, Number.NaN, Number.POSITIVE_INFINITY])(
    'refuse une confiance hors [0,1] : %s',
    (confidence) => {
      const result = validateTagProposal({
        dimension: TagDimension.NATURE,
        tagValue: 'INFORMATION',
        confidence,
      });
      expect(result.issues.map((i) => i.code)).toContain('CONFIDENCE_RANGE');
    },
  );
});

describe('validateTagProposal — rattachement', () => {
  it('accepte un ATTACHMENT complet', () => {
    const result = validateTagProposal({
      dimension: TagDimension.ATTACHMENT,
      tagValue: 'Axe concurrence',
      targetType: TagTargetType.AXE,
      targetId: 'axe-1',
    });
    expect(result.valid).toBe(true);
  });

  it('refuse un ATTACHMENT sans cible', () => {
    const result = validateTagProposal({
      dimension: TagDimension.ATTACHMENT,
      tagValue: 'Axe concurrence',
    });
    expect(result.issues.map((i) => i.code)).toEqual(
      expect.arrayContaining([
        'ATTACHMENT_TARGET_TYPE_REQUIRED',
        'ATTACHMENT_TARGET_ID_REQUIRED',
      ]),
    );
  });

  it('refuse une cible sur une dimension qui n’est pas ATTACHMENT', () => {
    const result = validateTagProposal({
      dimension: TagDimension.THEME,
      tagValue: 'CONCURRENCE',
      targetType: TagTargetType.AXE,
      targetId: 'axe-1',
    });
    expect(result.issues.map((i) => i.code)).toEqual(
      expect.arrayContaining([
        'TARGET_TYPE_NOT_ALLOWED',
        'TARGET_ID_NOT_ALLOWED',
      ]),
    );
  });
});

describe('validateTagProposal — statut de revue et validation', () => {
  it('accepte A_CONFIRMER proposé par le LLM', () => {
    const result = validateTagProposal({
      dimension: TagDimension.REVIEW_STATUS,
      tagValue: 'A_CONFIRMER',
      source: TagSource.LLM,
    });
    expect(result.valid).toBe(true);
  });

  it('refuse VALIDE proposé par le LLM', () => {
    const result = validateTagProposal({
      dimension: TagDimension.REVIEW_STATUS,
      tagValue: 'VALIDE',
      source: TagSource.LLM,
    });
    expect(result.issues.map((i) => i.code)).toContain(
      'LLM_REVIEW_STATUS_FORBIDDEN',
    );
  });

  it('accepte VALIDE proposé et validé par un analyste', () => {
    const result = validateTagProposal({
      dimension: TagDimension.REVIEW_STATUS,
      tagValue: 'VALIDE',
      source: TagSource.ANALYST,
      validated: true,
    });
    expect(result.valid).toBe(true);
  });

  it('refuse un statut de revue inconnu', () => {
    const result = validateTagProposal({
      dimension: TagDimension.REVIEW_STATUS,
      tagValue: 'PEUT_ETRE',
      source: TagSource.ANALYST,
    });
    expect(result.issues.map((i) => i.code)).toContain(
      'REVIEW_STATUS_INVALID',
    );
  });

  it('refuse validated=true pour une étiquette LLM', () => {
    const result = validateTagProposal({
      dimension: TagDimension.NATURE,
      tagValue: 'INFORMATION',
      source: TagSource.LLM,
      validated: true,
    });
    expect(result.issues.map((i) => i.code)).toContain('LLM_CANNOT_VALIDATE');
  });
});

describe('validateTagProposal — définitions du projet', () => {
  it('ne bloque pas une valeur inconnue par défaut', () => {
    const result = validateTagProposal(
      { dimension: TagDimension.THEME, tagValue: 'NOUVEAU' },
      { projectId: 'p1', definitions },
    );
    expect(result.valid).toBe(true);
    expect(result.definition).toBeNull();
  });

  it('bloque une valeur inconnue si requireDefinition', () => {
    const result = validateTagProposal(
      { dimension: TagDimension.THEME, tagValue: 'NOUVEAU' },
      { projectId: 'p1', definitions, requireDefinition: true },
    );
    expect(result.issues.map((i) => i.code)).toContain(
      'DEFINITION_NOT_FOUND',
    );
  });

  it('retourne la valeur canonique quand un alias est proposé', () => {
    const result = validateTagProposal(
      { dimension: TagDimension.THEME, tagValue: 'Compétition' },
      { projectId: 'p1', definitions, requireDefinition: true },
    );
    expect(result.valid).toBe(true);
    expect(result.canonicalValue).toBe('CONCURRENCE');
    expect(result.definition?.projectId).toBe('p1');
  });

  it('ne résout jamais une définition d’un autre projet', () => {
    const result = validateTagProposal(
      { dimension: TagDimension.THEME, tagValue: 'REGLEMENTATION' },
      { projectId: 'p1', definitions, requireDefinition: true },
    );
    expect(result.valid).toBe(false);
    expect(result.issues.map((i) => i.code)).toContain(
      'DEFINITION_NOT_FOUND',
    );
  });

  it('exige un projectId quand des définitions sont fournies', () => {
    const result = validateTagProposal(
      { dimension: TagDimension.THEME, tagValue: 'CONCURRENCE' },
      { definitions, requireDefinition: true },
    );
    expect(result.issues.map((i) => i.code)).toContain('PROJECT_REQUIRED');
  });
});

describe('validateEvidenceOffsets', () => {
  it('accepte une preuve historique sans offsets', () => {
    const result = validateEvidenceOffsets({});
    expect(result.valid).toBe(true);
    expect(result.offsets).toEqual({
      paragraphIndex: null,
      charStart: null,
      charEnd: null,
      pageNumber: null,
    });
  });

  it('accepte des offsets complets et cohérents', () => {
    const result = validateEvidenceOffsets({
      paragraphIndex: 2,
      charStart: 100,
      charEnd: 220,
      pageNumber: 3,
    });
    expect(result.valid).toBe(true);
  });

  it('refuse des offsets partiels', () => {
    const result = validateEvidenceOffsets({ paragraphIndex: 1, charStart: 10 });
    expect(result.issues.map((i) => i.code)).toContain('OFFSETS_PARTIAL');
  });

  it('refuse un offset négatif', () => {
    const result = validateEvidenceOffsets({
      paragraphIndex: -1,
      charStart: 0,
      charEnd: 10,
    });
    expect(result.issues.map((i) => i.code)).toContain('OFFSET_INVALID');
  });

  it('refuse charEnd <= charStart', () => {
    const result = validateEvidenceOffsets({
      paragraphIndex: 0,
      charStart: 10,
      charEnd: 10,
    });
    expect(result.issues.map((i) => i.code)).toContain('OFFSET_RANGE');
  });

  it('refuse une page invalide', () => {
    const result = validateEvidenceOffsets({
      paragraphIndex: 0,
      charStart: 0,
      charEnd: 10,
      pageNumber: 0,
    });
    expect(result.issues.map((i) => i.code)).toContain(
      'PAGE_NUMBER_INVALID',
    );
  });

  it('refuse un offset non entier', () => {
    const result = validateEvidenceOffsets({
      paragraphIndex: 0.5,
      charStart: 0,
      charEnd: 10,
    });
    expect(result.issues.map((i) => i.code)).toContain('OFFSET_INVALID');
  });
});
