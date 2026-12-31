import { Injectable } from '@nestjs/common';
import {
  MatchMode,
  findPhraseOffsets,
  normalizeForComparison,
} from '../../common/text-normalize';

/**
 * Terme de filtrage de collecte.
 *
 * Un `ProjectKeyword` ouvre les mêmes options (phrase, alias, mode) que la
 * qualification. Les chaînes simples restent acceptées pour compatibilité
 * (legacy et mots-clés de plan).
 */
export interface CollectionKeywordTerm {
  phrase: string;
  aliases?: string[] | null;
  matchMode?: MatchMode | string | null;
}

export type KeywordInput = string | CollectionKeywordTerm;

interface PreparedKeyword {
  label: string;
  needle: string;
  matchMode: 'CONTAINS' | 'WORD';
}

export interface KeywordFilterEvaluation {
  decision: 'KEEP' | 'REJECT';
  matchedInclude: string[];
  matchedExclude: string[];
  includeConfigured: boolean;
}

/**
 * Lot 3 — filtre de collecte aligné sur la normalisation de qualification.
 *
 * - casse et accents ignorés pour la comparaison (`normalizeForComparison`) ;
 * - `WORD` (défaut) exige des frontières de mots : « art » ne matche pas
 *   « partir » ;
 * - `CONTAINS` reste disponible pour les expressions explicitement déclarées ;
 * - `EXACT` est traité comme une phrase à frontières de mots (un filtre de
 *   collecte ne doit jamais exiger l'égalité avec tout le document) ;
 * - aucun filtrage si la liste est vide.
 */
@Injectable()
export class KeywordFilter {
  filterInclude(items: any[], keywords: KeywordInput[]): any[] {
    const prepared = this.prepareKeywords(keywords, 'WORD');
    if (prepared.length === 0) return items;
    return items.filter((item) => {
      const text = this.prepareText(item);
      return prepared.some((keyword) => this.matches(text, keyword));
    });
  }

  filterExclude(items: any[], keywords: KeywordInput[]): any[] {
    const prepared = this.prepareKeywords(keywords, 'WORD');
    if (prepared.length === 0) return items;
    return items.filter((item) => {
      const text = this.prepareText(item);
      return !prepared.some((keyword) => this.matches(text, keyword));
    });
  }

  /** Évaluation explicable d’un item, avec les termes effectivement déclenchés. */
  evaluateItem(
    item: any,
    includeKeywords: KeywordInput[] = [],
    excludeKeywords: KeywordInput[] = [],
  ): KeywordFilterEvaluation {
    return this.evaluatePrepared(
      item,
      this.prepareKeywords(includeKeywords, 'WORD'),
      this.prepareKeywords(excludeKeywords, 'WORD'),
    );
  }

  /** Batch variant: normalizes configured terms once per source batch. */
  evaluateItems(
    items: any[],
    includeKeywords: KeywordInput[] = [],
    excludeKeywords: KeywordInput[] = [],
  ): Array<{ item: any; evaluation: KeywordFilterEvaluation }> {
    const includes = this.prepareKeywords(includeKeywords, 'WORD');
    const excludes = this.prepareKeywords(excludeKeywords, 'WORD');
    return items.map((item) => ({
      item,
      evaluation: this.evaluatePrepared(item, includes, excludes),
    }));
  }

  private evaluatePrepared(
    item: any,
    includes: PreparedKeyword[],
    excludes: PreparedKeyword[],
  ): KeywordFilterEvaluation {
    const text = this.prepareText(item);
    const matchedInclude = includes
      .filter((keyword) => this.matches(text, keyword))
      .map((keyword) => keyword.label);
    const matchedExclude = excludes
      .filter((keyword) => this.matches(text, keyword))
      .map((keyword) => keyword.label);
    const includePassed = includes.length === 0 || matchedInclude.length > 0;
    return {
      decision: includePassed && matchedExclude.length === 0 ? 'KEEP' : 'REJECT',
      matchedInclude,
      matchedExclude,
      includeConfigured: includes.length > 0,
    };
  }

  /** Méthode legacy (compatibilité). */
  filter(items: any[], keywords: KeywordInput[]): any[] {
    return this.filterInclude(items, keywords);
  }

  private prepareKeywords(
    keywords: KeywordInput[] | null | undefined,
    defaultMode: 'WORD',
  ): PreparedKeyword[] {
    if (!keywords || keywords.length === 0) return [];
    const seen = new Set<string>();
    const prepared: PreparedKeyword[] = [];

    const add = (rawPhrase: unknown, mode: string | null | undefined) => {
      if (typeof rawPhrase !== 'string' || !rawPhrase.trim()) return;
      const needle = normalizeForComparison(rawPhrase, true);
      if (!needle) return;
      const matchMode = String(mode || defaultMode).toUpperCase() === 'CONTAINS'
        ? 'CONTAINS'
        : 'WORD';
      const key = `${matchMode}:${needle}`;
      if (seen.has(key)) return;
      seen.add(key);
      prepared.push({ label: rawPhrase.trim(), needle, matchMode });
    };

    for (const keyword of keywords) {
      if (typeof keyword === 'string') {
        add(keyword, defaultMode);
        continue;
      }
      if (!keyword || typeof keyword !== 'object') continue;
      add(keyword.phrase, keyword.matchMode);
      for (const alias of keyword.aliases || []) {
        add(alias, keyword.matchMode);
      }
    }
    return prepared;
  }

  private prepareText(item: any): string {
    return normalizeForComparison(this.extractText(item), true);
  }

  private matches(text: string, keyword: PreparedKeyword): boolean {
    if (!text) return false;
    if (keyword.matchMode === 'CONTAINS') {
      return text.includes(keyword.needle);
    }
    return (
      findPhraseOffsets(text, keyword.needle, 'WORD', 1).length > 0
    );
  }

  /** Extraction texte depuis title + content + description RSS. */
  private extractText(item: any): string {
    return [
      item?.title || '',
      item?.content || '',
      item?.content_raw || '',
      item?.description || '',
    ]
      .join(' ')
      .trim();
  }
}
