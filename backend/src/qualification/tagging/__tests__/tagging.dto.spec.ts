import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  ProposeTagsDto,
  SetEvidenceLocationDto,
  UpsertTagDefinitionDto,
  ValidateTagDto,
} from '../dto/tagging.dto';

/** Contrat de données P1-01 : les DTO refusent provenance et validation. */

async function errorsOf<T extends object>(
  cls: new () => T,
  payload: any,
): Promise<string[]> {
  const instance = plainToInstance(cls, payload);
  const errors = await validate(instance as object, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  const flat: string[] = [];
  const walk = (list: any[], prefix = '') => {
    for (const error of list) {
      for (const constraint of Object.keys(error.constraints ?? {})) {
        flat.push(`${prefix}${error.property}:${constraint}`);
      }
      if (error.children?.length) {
        walk(error.children, `${prefix}${error.property}.`);
      }
    }
  };
  walk(errors);
  return flat;
}

describe('tagging.dto — contrat des propositions', () => {
  it('D1 refuse `source` dans un élément (whitelistValidation)', async () => {
    const errors = await errorsOf(ProposeTagsDto, {
      tags: [{ dimension: 'NATURE', tagValue: 'X', source: 'ANALYST' }],
    });
    expect(errors).toContain('tags.0.source:whitelistValidation');
  });

  it('D1bis refuse `source: RULE` dans un élément', async () => {
    const errors = await errorsOf(ProposeTagsDto, {
      tags: [{ dimension: 'NATURE', tagValue: 'X', source: 'RULE' }],
    });
    expect(errors).toContain('tags.0.source:whitelistValidation');
  });

  it('D2 refuse `validated` dans un élément', async () => {
    const errors = await errorsOf(ProposeTagsDto, {
      tags: [{ dimension: 'NATURE', tagValue: 'X', validated: true }],
    });
    expect(errors).toContain('tags.0.validated:whitelistValidation');
  });

  it('D2bis refuse les propriétés internes (definition_id, is_system)', async () => {
    const errors = await errorsOf(ProposeTagsDto, {
      tags: [
        {
          dimension: 'NATURE',
          tagValue: 'X',
          definition_id: 'def-1',
          is_system: true,
        },
      ],
    });
    expect(errors).toContain('tags.0.definition_id:whitelistValidation');
    expect(errors).toContain('tags.0.is_system:whitelistValidation');
  });

  it('D3 refuse une dimension inconnue', async () => {
    const errors = await errorsOf(ProposeTagsDto, {
      tags: [{ dimension: 'XXX', tagValue: 'X' }],
    });
    expect(errors).toContain('tags.0.dimension:isIn');
  });

  it('D4 refuse `confidence > 1`', async () => {
    const errors = await errorsOf(ProposeTagsDto, {
      tags: [{ dimension: 'NATURE', tagValue: 'X', confidence: 1.5 }],
    });
    expect(errors).toContain('tags.0.confidence:max');
  });

  it('D5 refuse un tableau vide', async () => {
    const errors = await errorsOf(ProposeTagsDto, { tags: [] });
    expect(errors).toContain('tags:arrayMinSize');
  });

  it('D5bis refuse `tags` absent', async () => {
    const errors = await errorsOf(ProposeTagsDto, {});
    expect(errors.length).toBeGreaterThan(0);
  });

  it('D6 refuse plus de 50 éléments', async () => {
    const tags = Array.from({ length: 51 }, () => ({
      dimension: 'NATURE',
      tagValue: 'X',
    }));
    const errors = await errorsOf(ProposeTagsDto, { tags });
    expect(errors).toContain('tags:arrayMaxSize');
  });

  it('D7 accepte un corps minimal valide', async () => {
    const errors = await errorsOf(ProposeTagsDto, {
      tags: [{ dimension: 'NATURE', tagValue: 'X' }],
    });
    expect(errors).toEqual([]);
  });

  it('D7bis accepte justification et cible ATTACHMENT', async () => {
    const errors = await errorsOf(ProposeTagsDto, {
      tags: [
        {
          dimension: 'ATTACHMENT',
          tagValue: 'X',
          targetType: 'OBJECTIF',
          targetId: 'obj-1',
          confidence: 0.4,
          justification: 'Extrait du document.',
        },
      ],
      requireDefinition: true,
      strict: false,
    });
    expect(errors).toEqual([]);
  });

  it('D8 refuse `pageNumber: 0` dans la localisation', async () => {
    const errors = await errorsOf(SetEvidenceLocationDto, { pageNumber: 0 });
    expect(errors).toContain('pageNumber:min');
  });

  it('D8bis accepte les offsets nullables', async () => {
    const errors = await errorsOf(SetEvidenceLocationDto, {
      paragraphIndex: null,
      charStart: null,
      charEnd: null,
      pageNumber: null,
    });
    expect(errors).toEqual([]);
  });

  it('D9 refuse un corps de validation vide', async () => {
    const errors = await errorsOf(ValidateTagDto, {});
    expect(errors).toContain('validated:isBoolean');
  });

  it('D9bis accepte `validated: false`', async () => {
    const errors = await errorsOf(ValidateTagDto, { validated: false });
    expect(errors).toEqual([]);
  });

  it('D10 refuse `is_system` sur une définition', async () => {
    const errors = await errorsOf(UpsertTagDefinitionDto, {
      dimension: 'NATURE',
      value: 'X',
      is_system: true,
    });
    expect(errors).toContain('is_system:whitelistValidation');
  });
});
