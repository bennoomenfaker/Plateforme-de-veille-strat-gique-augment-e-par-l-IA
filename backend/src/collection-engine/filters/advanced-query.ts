/**
 * Moteur de filtrage avancé inspiré de Google Alerts (logique pure, sans I/O).
 *
 * Supporte :
 * - Opérateurs booléens AND / OR / NOT et parenthèses `(...)`
 * - Expressions exactes `"..."`
 * - Exclusions `-mot` et `-"phrase exacte"`
 * - Filtres de domaine `site:domaine.com` et `-site:domaine.com`
 * - Groupes de mots-clés : required, alternatives, context, priority, synonyms
 * - Trois types d'exclusion : STRICT (REJECT), SOFT (REVIEW), CONTEXTUAL (REVIEW)
 * - Normalisation multilingue FR / EN / AR (accents latins, harakat/tatweel arabes,
 *   variantes alef/ya/ta marbuta)
 * - Recherche ciblée dans `title`, `summary`, `content`
 * - Filtres : langues, dates UTC, types documentaires, whitelist/blacklist domaines
 * - Adaptation explicite aux capacités réelles de chaque connecteur (RSS/WEB/API/PDF/UPLOAD)
 * - Traçabilité complète : aucune perte ni rejet silencieux.
 */
import * as crypto from 'crypto';
import {
  escapeRegExp,
  foldDiacritics,
  normalizeForMatch,
} from '../../common/text-normalize';

export type SearchField = 'title' | 'summary' | 'content';
export type ExclusionSeverity = 'STRICT' | 'SOFT' | 'CONTEXTUAL';
export type FilterDecision = 'KEEP' | 'REVIEW' | 'REJECT';
export type GroupLogic = 'NONE' | 'OR' | 'AND';
export type FilterGroupKey =
  | 'required'
  | 'alternatives'
  | 'context'
  | 'priority'
  | 'exactPhrases'
  | 'exclusions'
  | 'synonyms';

export interface ExclusionTerm {
  term: string;
  severity: ExclusionSeverity;
  note?: string;
  /** Pour CONTEXTUAL : ne déclenche l'exclusion que si l'un de ces termes co-apparaît. */
  contextTerms?: string[];
  /** Pour CONTEXTUAL : annule l'exclusion si l'un de ces termes protecteurs apparaît. */
  unlessContext?: string[];
  /** Pour CONTEXTUAL : si vrai et contexte confirmé, rejette (REJECT) au lieu de REVIEW. */
  strictWhenContextMatched?: boolean;
}

export interface SynonymGroup {
  canonical: string;
  aliases: string[];
}

export interface CollectionFilterRules {
  /** Version incrémentale de la configuration (traçabilité). */
  version?: number;
  /** Nom optionnel (utile pour les modèles réutilisables). */
  name?: string;
  /** Expression de requête avancée (ex: `("énergie solaire" OR solar*) AND Tunisie -emploi site:reuters.com`). */
  query?: string;
  /** Champs analysés (par défaut : title, summary, content). */
  fields?: SearchField[];
  /** Groupes de mots-clés. */
  required?: string[];
  alternatives?: string[];
  context?: string[];
  /** Logique appliquée au groupe contexte : NONE (informatif, défaut), OR ou AND. */
  contextLogic?: GroupLogic;
  priority?: string[];
  exactPhrases?: string[];
  exactPhrasesLogic?: 'AND' | 'OR';
  synonyms?: SynonymGroup[];
  /** Activation/désactivation par groupe sans perdre les termes saisis. */
  enabledGroups?: Partial<Record<FilterGroupKey, boolean>>;
  /** Exclusions typées (STRICT / SOFT / CONTEXTUAL). */
  exclusions?: ExclusionTerm[];
  /** Filtres complémentaires. */
  languages?: string[];
  dateFrom?: string | null;
  dateTo?: string | null;
  documentTypes?: string[];
  allowedDomains?: string[];
  blockedDomains?: string[];
  authors?: string[];
  publishers?: string[];
  geographies?: string[];
}

export interface FilterCandidateItem {
  id?: string;
  title?: string | null;
  summary?: string | null;
  description?: string | null;
  content?: string | null;
  content_raw?: string | null;
  url?: string | null;
  article_url?: string | null;
  source_url?: string | null;
  source_name?: string | null;
  source_type?: string | null;
  language?: string | null;
  document_type?: string | null;
  author?: string | null;
  publisher?: string | null;
  geography?: string | null;
  publishedAt?: Date | string | null;
  published_at?: Date | string | null;
}

export interface FilterEvaluationTrace {
  decision: FilterDecision;
  matchedTerms: string[];
  priorityTerms: string[];
  contextTerms: string[];
  matchedGroups: FilterGroupKey[];
  excludedTerms: Array<{
    term: string;
    severity: ExclusionSeverity;
    field: string;
    note?: string;
    matchedContext?: string[];
    suppressedBy?: string[];
  }>;
  suppressedExclusions: Array<{ term: string; suppressedBy: string[] }>;
  matchedFields: SearchField[];
  rulesTriggered: string[];
  reasons: string[];
  domain: string | null;
  canonicalUrl: string | null;
  rulesVersion: number | null;
  rulesHash: string;
  priorityBoost: boolean;
}

export interface ConnectorQueryAdaptation {
  connector: string;
  nativeQuerySupported: boolean;
  postFilterRequired: boolean;
  appliedNativeQuery: string | null;
  localFilters: string[];
  warnings: string[];
}

/** Normalisation FR / EN / AR pour comparaison (accents + diacritiques arabes). */
export function normalizeMultilingual(value: string | null | undefined): string {
  const base = normalizeForMatch(value);
  if (!base) return '';
  return foldDiacritics(base)
    // Diacritiques arabes (harakat, shadda, sukun, tanwin, superscript alef) et tatweel
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    // Unification des variantes d'alef
    .replace(/[أإآٱ]/g, 'ا')
    // Unification ya / alef maqsura
    .replace(/ى/g, 'ي')
    // Unification ta marbuta → ha pour rapprochement souple
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ')
    .trim();
}

const TRACKING_PARAMS = [
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'utm_id',
  'fbclid',
  'gclid',
  'gbraid',
  'wbraid',
  'mc_cid',
  'mc_eid',
  'ref',
  'ref_src',
];

/** Normalise une URL canonique (supprime tracking & hash, trie les params utiles). */
export function canonicalizeCollectionUrl(
  value: string | null | undefined,
): string | null {
  const raw = (value || '').trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    parsed.hash = '';
    for (const param of TRACKING_PARAMS) {
      parsed.searchParams.delete(param);
    }
    const sorted = Array.from(parsed.searchParams.entries()).sort(([a], [b]) =>
      a.localeCompare(b),
    );
    parsed.search = '';
    for (const [k, v] of sorted) {
      parsed.searchParams.append(k, v);
    }
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const path = parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/+$/, '');
    const port = parsed.port ? `:${parsed.port}` : '';
    const qs = parsed.search;
    return `${parsed.protocol.toLowerCase()}//${host}${port}${path}${qs}`;
  } catch {
    return null;
  }
}

export function extractDomain(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const parsed = new URL(value);
    return parsed.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

export function sha256Hex(value: string | null | undefined): string {
  return crypto
    .createHash('sha256')
    .update(normalizeMultilingual(value))
    .digest('hex');
}

function domainMatches(host: string | null, ruleDomain: string): boolean {
  if (!host) return false;
  const cleanHost = host.toLowerCase().replace(/^www\./, '');
  const cleanRule = ruleDomain.toLowerCase().replace(/^www\./, '').trim();
  if (!cleanRule) return false;
  return cleanHost === cleanRule || cleanHost.endsWith(`.${cleanRule}`);
}

/** Normalise un terme tout en conservant les jokers `*` pour la troncature. */
function normalizeTermPattern(rawTerm: string): string {
  const parts = String(rawTerm || '').split('*');
  return parts.map((p) => normalizeMultilingual(p)).join('*').trim();
}

function termInText(haystack: string, rawTerm: string): boolean {
  if (!haystack || !rawTerm) return false;
  if (rawTerm.includes('*')) {
    const normalizedPattern = normalizeTermPattern(rawTerm);
    if (!normalizedPattern || normalizedPattern === '*') return false;
    const regexBody = normalizedPattern
      .split('*')
      .map((segment) =>
        segment
          .split(' ')
          .filter(Boolean)
          .map(escapeRegExp)
          .join('\\s+'),
      )
      .join('[\\p{L}\\p{N}]{0,30}');
    if (!regexBody) return false;
    const regex = new RegExp(`(?<![\\p{L}\\p{N}])${regexBody}(?![\\p{L}\\p{N}])`, 'gu');
    return regex.test(haystack);
  }
  const needle = normalizeMultilingual(rawTerm);
  if (!needle) return false;
  const pattern = needle
    .split(' ')
    .filter(Boolean)
    .map(escapeRegExp)
    .join('\\s+');
  if (!pattern) return false;
  const regex = new RegExp(`(?<![\\p{L}\\p{N}])${pattern}(?![\\p{L}\\p{N}])`, 'gu');
  return regex.test(haystack);
}

/** Vérifie la proximité entre deux termes ou plus (ex: "intelligence artificielle"~3). */
function proximityInText(haystack: string, phrase: string, maxDistance: number): boolean {
  const needleTerms = normalizeMultilingual(phrase)
    .split(' ')
    .filter(Boolean);
  if (!haystack || needleTerms.length < 2) {
    return termInText(haystack, phrase);
  }
  const tokens = haystack.match(/[\p{L}\p{N}]+/gu) || [];
  if (tokens.length === 0) return false;
  const distance = Math.max(0, Math.min(20, Math.trunc(maxDistance)));

  const positionsByTerm: number[][] = needleTerms.map((term) => {
    const positions: number[] = [];
    for (let idx = 0; idx < tokens.length; idx++) {
      if (tokens[idx] === term) positions.push(idx);
    }
    return positions;
  });
  if (positionsByTerm.some((arr) => arr.length === 0)) return false;

  // Vérifie qu'il existe au moins une fenêtre où tous les termes sont proches.
  const firstPositions = positionsByTerm[0];
  for (const anchor of firstPositions) {
    let ok = true;
    for (let t = 1; t < positionsByTerm.length; t++) {
      const hasNearby = positionsByTerm[t].some((p) => Math.abs(p - anchor) <= distance + needleTerms.length - 1);
      if (!hasNearby) {
        ok = false;
        break;
      }
    }
    if (ok) return true;
  }
  return false;
}

/** Empreinte déterministe SHA-256 d'une configuration de règles de filtrage. */
export function computeRulesHash(rules: CollectionFilterRules = {}): string {
  const canonical = {
    query: (rules.query || '').trim(),
    fields: [...(rules.fields || ['title', 'summary', 'content'])].sort(),
    required: [...(rules.required || [])].map((s) => normalizeMultilingual(s)).sort(),
    alternatives: [...(rules.alternatives || [])].map((s) => normalizeMultilingual(s)).sort(),
    context: [...(rules.context || [])].map((s) => normalizeMultilingual(s)).sort(),
    contextLogic: rules.contextLogic || 'NONE',
    priority: [...(rules.priority || [])].map((s) => normalizeMultilingual(s)).sort(),
    exactPhrases: [...(rules.exactPhrases || [])].map((s) => normalizeMultilingual(s)).sort(),
    exactPhrasesLogic: rules.exactPhrasesLogic || 'OR',
    enabledGroups: rules.enabledGroups || {},
    synonyms: (rules.synonyms || [])
      .map((g) => ({
        c: normalizeMultilingual(g.canonical),
        a: [...(g.aliases || [])].map((x) => normalizeMultilingual(x)).sort(),
      }))
      .sort((a, b) => a.c.localeCompare(b.c)),
    exclusions: (rules.exclusions || [])
      .map((e) => ({
        t: normalizeMultilingual(e.term),
        s: e.severity,
        ct: [...(e.contextTerms || [])].map((x) => normalizeMultilingual(x)).sort(),
        uc: [...(e.unlessContext || [])].map((x) => normalizeMultilingual(x)).sort(),
        sc: Boolean(e.strictWhenContextMatched),
      }))
      .sort((a, b) => `${a.s}:${a.t}`.localeCompare(`${b.s}:${b.t}`)),
    languages: [...(rules.languages || [])].map((l) => l.toLowerCase()).sort(),
    dateFrom: rules.dateFrom || null,
    dateTo: rules.dateTo || null,
    documentTypes: [...(rules.documentTypes || [])].map((t) => t.toUpperCase()).sort(),
    allowedDomains: [...(rules.allowedDomains || [])].map((d) => d.toLowerCase()).sort(),
    blockedDomains: [...(rules.blockedDomains || [])].map((d) => d.toLowerCase()).sort(),
    authors: [...(rules.authors || [])].map((a) => normalizeMultilingual(a)).sort(),
    publishers: [...(rules.publishers || [])].map((p) => normalizeMultilingual(p)).sort(),
    geographies: [...(rules.geographies || [])].map((g) => normalizeMultilingual(g)).sort(),
  };
  return crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex').slice(0, 16);
}

// ─── Parser de requêtes style Google Alerts ───────────────────────────────────

type Token =
  | { type: 'AND' | 'OR' | 'NOT' | 'LPAREN' | 'RPAREN' }
  | { type: 'TERM'; value: string; exact: boolean; negated: boolean; proximity?: number }
  | { type: 'SITE'; value: string; negated: boolean };

type AstNode =
  | { type: 'AND' | 'OR'; left: AstNode; right: AstNode }
  | { type: 'NOT'; operand: AstNode }
  | { type: 'SITE'; value: string }
  | { type: 'TERM'; value: string; exact: boolean; proximity?: number };

export interface ParsedAdvancedQuery {
  ast: AstNode | null;
  includedSites: string[];
  excludedSites: string[];
  inlineExclusions: string[];
  positiveTerms: string[];
  syntaxErrors: string[];
  raw: string;
}

function tokenizeQuery(raw: string): Token[] {
  const tokens: Token[] = [];
  const input = (raw || '').trim();
  let i = 0;

  while (i < input.length) {
    while (i < input.length && /\s/.test(input[i])) i++;
    if (i >= input.length) break;

    const ch = input[i];
    if (ch === '(') {
      tokens.push({ type: 'LPAREN' });
      i++;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'RPAREN' });
      i++;
      continue;
    }

    let negated = false;
    if (ch === '-' && i + 1 < input.length && !/\s/.test(input[i + 1])) {
      negated = true;
      i++;
    }

    if (input[i] === '"') {
      i++;
      let phrase = '';
      while (i < input.length && input[i] !== '"') {
        phrase += input[i++];
      }
      if (input[i] === '"') i++;
      let proximity: number | undefined;
      if (input[i] === '~') {
        let num = '';
        let j = i + 1;
        while (j < input.length && /\d/.test(input[j])) {
          num += input[j++];
        }
        if (num) {
          proximity = Math.max(0, Math.min(20, parseInt(num, 10)));
          i = j;
        }
      }
      if (phrase.trim()) {
        tokens.push({
          type: 'TERM',
          value: phrase.trim(),
          exact: true,
          negated,
          ...(proximity !== undefined ? { proximity } : {}),
        });
      }
      continue;
    }

    let word = '';
    while (i < input.length && !/[\s()]/.test(input[i])) {
      word += input[i++];
    }
    if (!word) continue;

    if (!negated) {
      const upper = word.toUpperCase();
      if (upper === 'AND') {
        tokens.push({ type: 'AND' });
        continue;
      }
      if (upper === 'OR') {
        tokens.push({ type: 'OR' });
        continue;
      }
      if (upper === 'NOT') {
        tokens.push({ type: 'NOT' });
        continue;
      }
    }

    const siteMatch = /^site:(.+)$/i.exec(word);
    if (siteMatch) {
      const domain = siteMatch[1].trim().toLowerCase();
      if (domain) tokens.push({ type: 'SITE', value: domain, negated });
      continue;
    }

    tokens.push({ type: 'TERM', value: word, exact: false, negated });
  }

  return tokens;
}

export function parseAdvancedQuery(rawQuery: string | null | undefined): ParsedAdvancedQuery {
  const raw = (rawQuery || '').trim();
  const includedSites: string[] = [];
  const excludedSites: string[] = [];
  const inlineExclusions: string[] = [];
  const positiveTerms: string[] = [];
  const syntaxErrors: string[] = [];

  if (!raw) {
    return {
      ast: null,
      includedSites,
      excludedSites,
      inlineExclusions,
      positiveTerms,
      syntaxErrors,
      raw,
    };
  }

  const rawTokens = tokenizeQuery(raw);
  if ((raw.match(/"/g) || []).length % 2 !== 0) {
    syntaxErrors.push('Une expression exacte contient un guillemet non fermé.');
  }
  let depth = 0;
  let expectsOperand = true;
  let previousWasOpeningGroup = false;
  for (const token of rawTokens) {
    if (token.type === 'LPAREN') {
      if (previousWasOpeningGroup) {
        syntaxErrors.push('Un groupe de requête ne peut pas être vide.');
      }
      depth += 1;
      expectsOperand = true;
      previousWasOpeningGroup = true;
      continue;
    }
    if (token.type === 'RPAREN') {
      if (depth === 0) {
        syntaxErrors.push('Parenthèse fermante sans parenthèse ouvrante.');
      } else {
        depth -= 1;
      }
      if (expectsOperand) {
        syntaxErrors.push('Un terme est requis avant la parenthèse fermante.');
      }
      expectsOperand = false;
      previousWasOpeningGroup = false;
      continue;
    }
    if (token.type === 'AND' || token.type === 'OR') {
      if (expectsOperand) {
        syntaxErrors.push(`L’opérateur ${token.type} n’a pas de terme à gauche.`);
      }
      expectsOperand = true;
      previousWasOpeningGroup = false;
      continue;
    }
    if (token.type === 'NOT') {
      if (!expectsOperand) expectsOperand = true;
      previousWasOpeningGroup = false;
      continue;
    }
    expectsOperand = false;
    previousWasOpeningGroup = false;
  }
  if (depth > 0) {
    syntaxErrors.push('Une parenthèse ouvrante n’est pas refermée.');
  }
  if (rawTokens.length > 0 && expectsOperand) {
    syntaxErrors.push('La requête se termine par un opérateur sans terme.');
  }
  const uniqueSyntaxErrors = [...new Set(syntaxErrors)];
  const exprTokens: Token[] = [];

  for (const tok of rawTokens) {
    if (tok.type === 'SITE') {
      if (tok.negated) excludedSites.push(tok.value);
      else includedSites.push(tok.value);
      exprTokens.push(tok);
    } else {
      if (tok.type === 'TERM') {
        if (tok.negated) inlineExclusions.push(tok.value);
        else positiveTerms.push(tok.value);
      }
      exprTokens.push(tok);
    }
  }

  let pos = 0;
  const peek = () => exprTokens[pos];
  const consume = () => exprTokens[pos++];

  const parsePrimary = (): AstNode | null => {
    const tok = peek();
    if (!tok) return null;
    if (tok.type === 'LPAREN') {
      consume();
      const inner = parseOr();
      if (peek()?.type === 'RPAREN') consume();
      return inner;
    }
    if (tok.type === 'SITE') {
      consume();
      const siteNode: AstNode = { type: 'SITE', value: tok.value };
      return tok.negated ? { type: 'NOT', operand: siteNode } : siteNode;
    }
    if (tok.type === 'TERM') {
      consume();
      const term: AstNode = {
        type: 'TERM',
        value: tok.value,
        exact: tok.exact,
        ...(tok.proximity !== undefined ? { proximity: tok.proximity } : {}),
      };
      return tok.negated ? { type: 'NOT', operand: term } : term;
    }
    return null;
  };

  const parseNot = (): AstNode | null => {
    if (peek()?.type === 'NOT') {
      consume();
      const operand = parseNot();
      if (!operand) return null;
      return { type: 'NOT', operand };
    }
    return parsePrimary();
  };

  const parseAnd = (): AstNode | null => {
    let left = parseNot();
    if (!left) return null;
    while (pos < exprTokens.length) {
      const next = peek();
      if (!next || next.type === 'OR' || next.type === 'RPAREN') break;
      if (next.type === 'AND') consume();
      const right = parseNot();
      if (!right) break;
      left = { type: 'AND', left, right };
    }
    return left;
  };

  const parseOr = (): AstNode | null => {
    let left = parseAnd();
    if (!left) return null;
    while (peek()?.type === 'OR') {
      consume();
      const right = parseAnd();
      if (!right) break;
      left = { type: 'OR', left, right };
    }
    return left;
  };

  const ast = parseOr();

  return {
    ast,
    includedSites: [...new Set(includedSites)],
    excludedSites: [...new Set(excludedSites)],
    inlineExclusions: [...new Set(inlineExclusions)],
    positiveTerms: [...new Set(positiveTerms)],
    syntaxErrors: uniqueSyntaxErrors,
    raw,
  };
}

function expandWithSynonyms(term: string, synonyms: SynonymGroup[] = []): string[] {
  const norm = normalizeMultilingual(term);
  if (!norm) return [];
  const expanded = new Set<string>([term]);
  for (const group of synonyms) {
    const all = [group.canonical, ...(group.aliases || [])].filter(Boolean);
    if (all.some((a) => normalizeMultilingual(a) === norm)) {
      all.forEach((a) => expanded.add(a));
    }
  }
  return Array.from(expanded);
}

function evaluateAst(
  node: AstNode,
  fieldsMap: Array<{ field: SearchField; text: string }>,
  synonyms: SynonymGroup[],
  matchedTerms: Set<string>,
  matchedFields: Set<SearchField>,
  domain: string | null,
): boolean {
  if (node.type === 'NOT') {
    const tempTerms = new Set<string>();
    const tempFields = new Set<SearchField>();
    return !evaluateAst(node.operand, fieldsMap, synonyms, tempTerms, tempFields, domain);
  }
  if (node.type === 'AND') {
    const leftOk = evaluateAst(node.left, fieldsMap, synonyms, matchedTerms, matchedFields, domain);
    if (!leftOk) return false;
    return evaluateAst(node.right, fieldsMap, synonyms, matchedTerms, matchedFields, domain);
  }
  if (node.type === 'OR') {
    const leftOk = evaluateAst(node.left, fieldsMap, synonyms, matchedTerms, matchedFields, domain);
    const rightOk = evaluateAst(node.right, fieldsMap, synonyms, matchedTerms, matchedFields, domain);
    return leftOk || rightOk;
  }
  if (node.type === 'SITE') {
    const ok = domainMatches(domain, node.value);
    if (ok) matchedTerms.add(`site:${node.value}`);
    return ok;
  }

  if (node.type !== 'TERM') return false;

  // TERM
  if (node.proximity !== undefined) {
    let proxHit = false;
    for (const f of fieldsMap) {
      if (proximityInText(f.text, node.value, node.proximity)) {
        matchedTerms.add(`"${node.value}"~${node.proximity}`);
        matchedFields.add(f.field);
        proxHit = true;
      }
    }
    return proxHit;
  }

  const variants = node.exact
    ? [node.value]
    : expandWithSynonyms(node.value, synonyms);
  let hit = false;
  for (const variant of variants) {
    for (const f of fieldsMap) {
      if (termInText(f.text, variant)) {
        matchedTerms.add(variant);
        matchedFields.add(f.field);
        hit = true;
      }
    }
  }
  return hit;
}

/**
 * Adapte les règles de filtrage aux capacités réelles du connecteur cible.
 * Ne prétend jamais que RSS ou HTML comprend la syntaxe Google Alerts.
 */
export function adaptQueryForConnector(
  rules: CollectionFilterRules,
  sourceType: string,
): ConnectorQueryAdaptation {
  const type = (sourceType || 'WEB').toUpperCase();
  const parsed = parseAdvancedQuery(rules.query);
  const localFilters: string[] = [];
  const warnings: string[] = [];
  const isGroupEnabled = (key: FilterGroupKey) => rules.enabledGroups?.[key] !== false;

  if (parsed.ast) localFilters.push('query_ast');
  if (parsed.syntaxErrors.length > 0) {
    localFilters.push('query_syntax_review');
    warnings.push(
      `Requête avancée mal formée : ${parsed.syntaxErrors.join(' ')}`,
    );
  }
  if (parsed.includedSites.length || rules.allowedDomains?.length) {
    localFilters.push('domain_whitelist');
  }
  if (parsed.excludedSites.length || rules.blockedDomains?.length) {
    localFilters.push('domain_blacklist');
  }
  if (isGroupEnabled('required') && rules.required?.length) localFilters.push('required_keywords');
  if (isGroupEnabled('alternatives') && rules.alternatives?.length) localFilters.push('alternative_keywords');
  if (isGroupEnabled('context') && rules.context?.length) localFilters.push('context_keywords');
  if (isGroupEnabled('priority') && rules.priority?.length) localFilters.push('priority_keywords');
  if (isGroupEnabled('exactPhrases') && rules.exactPhrases?.length) localFilters.push('exact_phrases');
  if (parsed.inlineExclusions.length || (isGroupEnabled('exclusions') && rules.exclusions?.length)) {
    localFilters.push('exclusions');
  }
  if (rules.languages?.length) localFilters.push('language');
  if (rules.dateFrom || rules.dateTo) localFilters.push('date_range_utc');
  if (rules.documentTypes?.length) localFilters.push('document_type');
  if (rules.authors?.length) localFilters.push('author');
  if (rules.publishers?.length) localFilters.push('publisher');
  if (rules.geographies?.length) localFilters.push('geography');

  if (parsed.raw.includes('*') || /"[^"]+"~\d+/.test(parsed.raw)) {
    warnings.push(
      'Les jokers (*) et opérateurs de proximité ("..."~N) sont exécutés localement par le moteur VeilleAI.',
    );
  }

  if (type === 'RSS') {
    if (parsed.raw) {
      warnings.push(
        'Les flux RSS/Atom ne supportent pas nativement la syntaxe booléenne Google Alerts : filtrage exécuté localement après collecte.',
      );
    }
    return {
      connector: type,
      nativeQuerySupported: false,
      postFilterRequired: localFilters.length > 0,
      appliedNativeQuery: null,
      localFilters,
      warnings,
    };
  }

  if (type === 'WEB' || type === 'PDF' || type === 'UPLOAD' || type === 'DOCUMENT') {
    if (parsed.includedSites.length) {
      warnings.push(
        `Filtre site: (${parsed.includedSites.join(', ')}) appliqué localement sur les URLs collectées.`,
      );
    }
    return {
      connector: type,
      nativeQuerySupported: false,
      postFilterRequired: localFilters.length > 0,
      appliedNativeQuery: null,
      localFilters,
      warnings,
    };
  }

  // Une API REST générique n'a pas de syntaxe de recherche garantie.
  if (parsed.raw) {
    warnings.push(
      'Capacités de recherche API non déclarées : la requête est appliquée localement, sans syntaxe native supposée.',
    );
  }
  return {
    connector: type,
    nativeQuerySupported: false,
    postFilterRequired: localFilters.length > 0,
    appliedNativeQuery: null,
    localFilters,
    warnings,
  };
}

/**
 * Évalue un document candidat selon les règles avancées.
 * Produit systématiquement une trace explicable (`KEEP` / `REVIEW` / `REJECT`).
 */
export function evaluateCollectionRules(
  item: FilterCandidateItem,
  rules: CollectionFilterRules = {},
): FilterEvaluationTrace {
  const isGroupEnabled = (key: FilterGroupKey) => rules.enabledGroups?.[key] !== false;
  const activeFields: SearchField[] =
    rules.fields && rules.fields.length > 0
      ? rules.fields
      : ['title', 'summary', 'content'];

  const fieldsMap: Array<{ field: SearchField; text: string }> = activeFields.map(
    (field) => {
      let raw = '';
      if (field === 'title') raw = item.title || '';
      else if (field === 'summary') raw = item.summary || item.description || '';
      else raw = item.content || item.content_raw || '';
      return { field, text: normalizeMultilingual(raw) };
    },
  );
  const combinedText = fieldsMap.map((f) => f.text).filter(Boolean).join(' ');

  const synonyms = isGroupEnabled('synonyms') ? (rules.synonyms || []) : [];
  const rawUrl = item.article_url || item.url || item.source_url || null;
  const canonicalUrl = canonicalizeCollectionUrl(rawUrl);
  const domain = extractDomain(rawUrl);

  const matchedTerms = new Set<string>();
  const priorityTerms = new Set<string>();
  const contextTerms = new Set<string>();
  const matchedGroups = new Set<FilterGroupKey>();
  const matchedFields = new Set<SearchField>();
  const excludedTerms: FilterEvaluationTrace['excludedTerms'] = [];
  const suppressedExclusions: Array<{ term: string; suppressedBy: string[] }> = [];
  const rulesTriggered: string[] = [];
  const reasons: string[] = [];

  let decision: FilterDecision = 'KEEP';
  const promote = (next: FilterDecision) => {
    if (next === 'REJECT') decision = 'REJECT';
    else if (next === 'REVIEW' && decision === 'KEEP') decision = 'REVIEW';
  };

  const parsed = parseAdvancedQuery(rules.query);
  const rulesHash = computeRulesHash(rules);

  // 1. Listes blanches et noires de domaines explicites
  // Les opérateurs inline `site:` / `-site:` sont évalués dans l'AST pour
  // préserver leur portée logique dans les expressions OR / NOT / parenthèses.
  const whitelist = (rules.allowedDomains || []).filter(Boolean);
  const blacklist = (rules.blockedDomains || []).filter(Boolean);

  if (blacklist.length > 0 && blacklist.some((d) => domainMatches(domain, d))) {
    rulesTriggered.push('DOMAIN_BLACKLIST');
    reasons.push(`Domaine bloqué (${domain}) par la liste noire.`);
    promote('REJECT');
  }
  if (whitelist.length > 0 && !whitelist.some((d) => domainMatches(domain, d))) {
    rulesTriggered.push('DOMAIN_WHITELIST');
    reasons.push(
      `Domaine (${domain || 'inconnu'}) absent de la liste blanche (${whitelist.join(', ')}).`,
    );
    promote('REJECT');
  }

  // 2. Filtre de langue
  if (rules.languages && rules.languages.length > 0) {
    const allowedLangs = rules.languages.map((l) => l.trim().toLowerCase()).filter(Boolean);
    const docLang = (item.language || '').trim().toLowerCase();
    if (docLang && docLang !== 'und' && !allowedLangs.includes(docLang)) {
      rulesTriggered.push('LANGUAGE_FILTER');
      reasons.push(`Langue "${docLang}" hors des langues cibles (${allowedLangs.join(', ')}).`);
      promote('REJECT');
    } else if (!docLang || docLang === 'und') {
      rulesTriggered.push('LANGUAGE_UNKNOWN');
      reasons.push('Langue du document inconnue : conservation pour revue.');
      promote('REVIEW');
    }
  }

  // 3. Filtre de date UTC
  const rawDate = item.publishedAt ?? item.published_at ?? null;
  if (rules.dateFrom || rules.dateTo) {
    const parsedDate = rawDate ? new Date(rawDate) : null;
    if (!parsedDate || Number.isNaN(parsedDate.getTime())) {
      rulesTriggered.push('DATE_UNKNOWN');
      reasons.push('Date de publication absente : envoyé en revue (non rejeté silencieusement).');
      promote('REVIEW');
    } else {
      const ts = parsedDate.getTime();
      if (rules.dateFrom) {
        const fromTs = new Date(rules.dateFrom).getTime();
        if (!Number.isNaN(fromTs) && ts < fromTs) {
          rulesTriggered.push('DATE_BEFORE_RANGE');
          reasons.push(`Publication antérieure à ${rules.dateFrom}.`);
          promote('REJECT');
        }
      }
      if (rules.dateTo) {
        const toTs = new Date(rules.dateTo).getTime();
        if (!Number.isNaN(toTs) && ts > toTs) {
          rulesTriggered.push('DATE_AFTER_RANGE');
          reasons.push(`Publication postérieure à ${rules.dateTo}.`);
          promote('REJECT');
        }
      }
    }
  }

  // 4. Filtre de type documentaire
  if (rules.documentTypes && rules.documentTypes.length > 0) {
    const allowedTypes = rules.documentTypes.map((t) => t.trim().toUpperCase()).filter(Boolean);
    const itemType = (item.document_type || item.source_type || '').trim().toUpperCase();
    if (itemType && !allowedTypes.includes(itemType)) {
      rulesTriggered.push('DOCUMENT_TYPE_FILTER');
      reasons.push(`Type documentaire "${itemType}" exclu (${allowedTypes.join(', ')}).`);
      promote('REJECT');
    }
  }

  // 4b. Filtres auteur / éditeur / zone géographique (jamais de rejet silencieux si absent)
  if (rules.authors && rules.authors.length > 0) {
    const authorNorm = normalizeMultilingual(item.author);
    if (!authorNorm) {
      rulesTriggered.push('AUTHOR_UNKNOWN');
      reasons.push('Auteur absent : envoyé en revue.');
      promote('REVIEW');
    } else if (!rules.authors.some((a) => authorNorm.includes(normalizeMultilingual(a)))) {
      rulesTriggered.push('AUTHOR_FILTER');
      reasons.push(`Auteur "${item.author}" hors de la liste ciblée (${rules.authors.join(', ')}).`);
      promote('REJECT');
    }
  }

  if (rules.publishers && rules.publishers.length > 0) {
    const pubNorm = normalizeMultilingual(item.publisher || item.source_name);
    if (!pubNorm) {
      rulesTriggered.push('PUBLISHER_UNKNOWN');
      reasons.push('Éditeur absent : envoyé en revue.');
      promote('REVIEW');
    } else if (!rules.publishers.some((p) => pubNorm.includes(normalizeMultilingual(p)))) {
      rulesTriggered.push('PUBLISHER_FILTER');
      reasons.push(`Éditeur "${item.publisher || item.source_name}" hors de la liste ciblée (${rules.publishers.join(', ')}).`);
      promote('REJECT');
    }
  }

  if (rules.geographies && rules.geographies.length > 0) {
    const geoNorm = normalizeMultilingual(item.geography);
    const matchedGeo = rules.geographies.some((g) => {
      const target = normalizeMultilingual(g);
      return Boolean(target && ((geoNorm && geoNorm.includes(target)) || termInText(combinedText, g)));
    });
    if (!matchedGeo) {
      rulesTriggered.push('GEOGRAPHY_NOT_MATCHED');
      reasons.push(`Zone géographique ciblée non détectée (${rules.geographies.join(', ')}) : revue conseillée.`);
      promote('REVIEW');
    }
  }

  // 5. Requête avancée (AST AND / OR / NOT / "..." / "..."~N / jokers *)
  if (parsed.syntaxErrors.length > 0) {
    rulesTriggered.push('ADVANCED_QUERY_INVALID');
    reasons.push(
      `Syntaxe de requête invalide : ${parsed.syntaxErrors.join(' ')} Requête envoyée en revue sans interprétation partielle.`,
    );
    promote('REVIEW');
  } else if (parsed.ast) {
    const astOk = evaluateAst(
      parsed.ast,
      fieldsMap,
      synonyms,
      matchedTerms,
      matchedFields,
      domain,
    );
    if (astOk) {
      rulesTriggered.push('ADVANCED_QUERY_MATCH');
      reasons.push('La requête avancée correspond au document.');
    } else {
      rulesTriggered.push('ADVANCED_QUERY_MISS');
      reasons.push(`La requête avancée "${parsed.raw}" ne correspond pas.`);
      promote('REJECT');
    }
  }

  // 6. Groupes de mots-clés : required, alternatives, exactPhrases, context, priority
  const matchGroup = (terms: string[] | undefined, exactOnly = false): string[] => {
    const hits: string[] = [];
    for (const term of terms || []) {
      const variants = exactOnly ? [term] : expandWithSynonyms(term, synonyms);
      let found = false;
      for (const variant of variants) {
        for (const f of fieldsMap) {
          if (termInText(f.text, variant)) {
            matchedTerms.add(variant);
            matchedFields.add(f.field);
            found = true;
          }
        }
      }
      if (found) hits.push(term);
    }
    return hits;
  };

  if (isGroupEnabled('required') && rules.required && rules.required.length > 0) {
    const hits = matchGroup(rules.required);
    if (hits.length === rules.required.length) {
      matchedGroups.add('required');
      rulesTriggered.push('REQUIRED_ALL_MATCH');
      reasons.push(`Tous les mots-clés obligatoires trouvés (${hits.join(', ')}).`);
    } else if (hits.length > 0) {
      matchedGroups.add('required');
      const missing = rules.required.filter((t) => !hits.includes(t));
      rulesTriggered.push('REQUIRED_PARTIAL');
      reasons.push(`Obligatoires manquants : ${missing.join(', ')} — envoyé en revue.`);
      promote('REVIEW');
    } else {
      rulesTriggered.push('REQUIRED_MISSING');
      reasons.push(`Aucun mot-clé obligatoire trouvé (${rules.required.join(', ')}).`);
      promote('REJECT');
    }
  }

  if (isGroupEnabled('alternatives') && rules.alternatives && rules.alternatives.length > 0) {
    const hits = matchGroup(rules.alternatives);
    if (hits.length > 0) {
      matchedGroups.add('alternatives');
      rulesTriggered.push('ALTERNATIVES_MATCH');
      reasons.push(`Terme(s) alternatif(s) détecté(s) : ${hits.join(', ')}.`);
    } else {
      rulesTriggered.push('ALTERNATIVES_MISSING');
      reasons.push(`Aucune alternative trouvée (${rules.alternatives.join(' | ')}).`);
      promote('REJECT');
    }
  }

  if (isGroupEnabled('exactPhrases') && rules.exactPhrases && rules.exactPhrases.length > 0) {
    const hits = matchGroup(rules.exactPhrases, true);
    const logic = rules.exactPhrasesLogic || 'OR';
    if (logic === 'AND') {
      if (hits.length === rules.exactPhrases.length) {
        matchedGroups.add('exactPhrases');
        rulesTriggered.push('EXACT_PHRASES_ALL_MATCH');
        reasons.push(`Toutes les expressions exactes trouvées (${hits.join(', ')}).`);
      } else {
        const missing = rules.exactPhrases.filter((t) => !hits.includes(t));
        rulesTriggered.push('EXACT_PHRASES_MISSING');
        reasons.push(`Expression(s) exacte(s) manquante(s) : ${missing.join(', ')}.`);
        promote(hits.length > 0 ? 'REVIEW' : 'REJECT');
      }
    } else if (hits.length > 0) {
      matchedGroups.add('exactPhrases');
      rulesTriggered.push('EXACT_PHRASES_MATCH');
      reasons.push(`Expression(s) exacte(s) trouvée(s) : ${hits.join(', ')}.`);
    } else {
      rulesTriggered.push('EXACT_PHRASES_MISSING');
      reasons.push(`Aucune expression exacte trouvée (${rules.exactPhrases.join(' | ')}).`);
      promote('REJECT');
    }
  }

  if (isGroupEnabled('priority') && rules.priority && rules.priority.length > 0) {
    const hits = matchGroup(rules.priority);
    if (hits.length > 0) {
      matchedGroups.add('priority');
      hits.forEach((h) => priorityTerms.add(h));
      rulesTriggered.push('PRIORITY_MATCH');
      reasons.push(`Terme(s) prioritaire(s) détecté(s) : ${hits.join(', ')} (priorité rehaussée).`);
    }
  }

  if (isGroupEnabled('context') && rules.context && rules.context.length > 0) {
    const hits = matchGroup(rules.context);
    const contextLogic: GroupLogic = rules.contextLogic || 'NONE';
    if (hits.length > 0) {
      matchedGroups.add('context');
      hits.forEach((h) => contextTerms.add(h));
      if (contextLogic === 'AND' && hits.length < rules.context.length) {
        const missing = rules.context.filter((t) => !hits.includes(t));
        rulesTriggered.push('CONTEXT_PARTIAL');
        reasons.push(`Contexte incomplet (${missing.join(', ')} manquant(s)) : envoyé en revue.`);
        promote('REVIEW');
      } else {
        rulesTriggered.push('CONTEXT_MATCH');
        reasons.push(`Terme(s) de contexte présent(s) : ${hits.join(', ')}.`);
      }
    } else if (contextLogic === 'OR' || contextLogic === 'AND') {
      rulesTriggered.push('CONTEXT_MISSING');
      reasons.push(`Aucun terme de contexte requis trouvé (${rules.context.join(', ')}) : envoyé en revue.`);
      promote('REVIEW');
    }
  }

  // 7. Exclusions typées : STRICT (REJECT), SOFT (REVIEW), CONTEXTUAL (contextTerms / unlessContext)
  // Les exclusions « -terme » sont déjà évaluées dans l'AST. Les appliquer
  // aussi comme filtre global casserait leur portée dans les expressions OR.
  const allExclusions: ExclusionTerm[] = isGroupEnabled('exclusions')
    ? (rules.exclusions || [])
    : [];

  for (const ex of allExclusions) {
    if (!ex?.term?.trim()) continue;
    for (const f of fieldsMap) {
      if (termInText(f.text, ex.term)) {
        if (ex.severity === 'STRICT') {
          matchedGroups.add('exclusions');
          excludedTerms.push({ term: ex.term, severity: ex.severity, field: f.field, note: ex.note });
          rulesTriggered.push('EXCLUSION_STRICT');
          reasons.push(`Exclusion stricte déclenchée : "${ex.term}" (champ ${f.field})${ex.note ? ` — ${ex.note}` : ''}.`);
          promote('REJECT');
        } else if (ex.severity === 'SOFT') {
          matchedGroups.add('exclusions');
          excludedTerms.push({ term: ex.term, severity: ex.severity, field: f.field, note: ex.note });
          rulesTriggered.push('EXCLUSION_SOFT');
          reasons.push(`Exclusion souple "${ex.term}" (champ ${f.field}) : vérification requise.`);
          promote('REVIEW');
        } else {
          // Exclusion contextuelle intelligente : vérifie les exceptions protectrices puis les termes déclencheurs.
          const protectiveHits = (ex.unlessContext || []).filter(
            (u) => u && termInText(combinedText, u),
          );
          if (protectiveHits.length > 0) {
            suppressedExclusions.push({ term: ex.term, suppressedBy: protectiveHits });
            rulesTriggered.push('EXCLUSION_CONTEXTUAL_SUPPRESSED');
            reasons.push(
              `Exclusion contextuelle "${ex.term}" levée grâce au contexte stratégique (${protectiveHits.join(', ')}).`,
            );
            break;
          }
          const requiredContext = (ex.contextTerms || []).filter(Boolean);
          if (requiredContext.length > 0) {
            const matchedCtx = requiredContext.filter((c) => termInText(combinedText, c));
            if (matchedCtx.length === 0) {
              suppressedExclusions.push({ term: ex.term, suppressedBy: ['aucun_contexte_excluant'] });
              rulesTriggered.push('EXCLUSION_CONTEXTUAL_IGNORED');
              reasons.push(
                `Terme "${ex.term}" présent sans contexte d'exclusion (${requiredContext.join(', ')}) : document conservé.`,
              );
              break;
            }
            matchedGroups.add('exclusions');
            excludedTerms.push({
              term: ex.term,
              severity: ex.severity,
              field: f.field,
              note: ex.note,
              matchedContext: matchedCtx,
            });
            rulesTriggered.push(
              ex.strictWhenContextMatched ? 'EXCLUSION_CONTEXTUAL_STRICT' : 'EXCLUSION_CONTEXTUAL',
            );
            reasons.push(
              `Exclusion contextuelle "${ex.term}" confirmée avec (${matchedCtx.join(', ')}) : ${
                ex.strictWhenContextMatched ? 'rejeté.' : 'revue humaine conseillée.'
              }`,
            );
            promote(ex.strictWhenContextMatched ? 'REJECT' : 'REVIEW');
          } else {
            matchedGroups.add('exclusions');
            excludedTerms.push({ term: ex.term, severity: ex.severity, field: f.field, note: ex.note });
            rulesTriggered.push('EXCLUSION_CONTEXTUAL');
            reasons.push(
              `Exclusion contextuelle "${ex.term}" (champ ${f.field})${
                priorityTerms.size > 0 ? ' malgré un terme prioritaire' : ''
              } : revue humaine conseillée.`,
            );
            promote('REVIEW');
          }
        }
        break;
      }
    }
  }

  if (reasons.length === 0) {
    reasons.push('Aucune règle restrictive déclenchée : document conservé.');
  }

  return {
    decision,
    matchedTerms: Array.from(matchedTerms),
    priorityTerms: Array.from(priorityTerms),
    contextTerms: Array.from(contextTerms),
    matchedGroups: Array.from(matchedGroups),
    excludedTerms,
    suppressedExclusions,
    matchedFields: Array.from(matchedFields),
    rulesTriggered: [...new Set(rulesTriggered)],
    reasons,
    domain,
    canonicalUrl,
    rulesVersion: rules.version ?? null,
    rulesHash,
    priorityBoost: priorityTerms.size > 0,
  };
}

export interface SimulationItemSnapshot {
  id: string;
  title: string | null;
  source_name: string | null;
  source_type: string | null;
  url: string | null;
  published_at: string | null;
  trace: FilterEvaluationTrace;
}

export interface SimulationComparisonDiff {
  id: string;
  title: string | null;
  source_name: string | null;
  url: string | null;
  before_decision: FilterDecision;
  after_decision: FilterDecision;
  before_rules: string[];
  after_rules: string[];
  before_reasons: string[];
  after_reasons: string[];
}

export interface SimulationComparisonResult {
  total_evaluated: number;
  before_counts: Record<FilterDecision, number>;
  after_counts: Record<FilterDecision, number>;
  delta: Record<FilterDecision, number>;
  changed_count: number;
  newly_kept: number;
  newly_reviewed: number;
  newly_rejected: number;
  changes: SimulationComparisonDiff[];
}

/**
 * Compare deux résultats de simulation sur les mêmes documents candidats
 * (avant / après modification des règles).
 */
export function compareSimulationEvaluations(
  beforeItems: SimulationItemSnapshot[],
  afterItems: SimulationItemSnapshot[],
): SimulationComparisonResult {
  const beforeCounts: Record<FilterDecision, number> = { KEEP: 0, REVIEW: 0, REJECT: 0 };
  const afterCounts: Record<FilterDecision, number> = { KEEP: 0, REVIEW: 0, REJECT: 0 };
  const beforeById = new Map<string, SimulationItemSnapshot>();

  for (const item of beforeItems) {
    beforeCounts[item.trace.decision] += 1;
    beforeById.set(item.id, item);
  }

  const changes: SimulationComparisonDiff[] = [];
  let newlyKept = 0;
  let newlyReviewed = 0;
  let newlyRejected = 0;

  for (const after of afterItems) {
    afterCounts[after.trace.decision] += 1;
    const before = beforeById.get(after.id);
    if (!before || before.trace.decision === after.trace.decision) continue;

    if (after.trace.decision === 'KEEP') newlyKept += 1;
    else if (after.trace.decision === 'REVIEW') newlyReviewed += 1;
    else newlyRejected += 1;

    changes.push({
      id: after.id,
      title: after.title,
      source_name: after.source_name,
      url: after.url,
      before_decision: before.trace.decision,
      after_decision: after.trace.decision,
      before_rules: before.trace.rulesTriggered,
      after_rules: after.trace.rulesTriggered,
      before_reasons: before.trace.reasons,
      after_reasons: after.trace.reasons,
    });
  }

  return {
    total_evaluated: afterItems.length,
    before_counts: beforeCounts,
    after_counts: afterCounts,
    delta: {
      KEEP: afterCounts.KEEP - beforeCounts.KEEP,
      REVIEW: afterCounts.REVIEW - beforeCounts.REVIEW,
      REJECT: afterCounts.REJECT - beforeCounts.REJECT,
    },
    changed_count: changes.length,
    newly_kept: newlyKept,
    newly_reviewed: newlyReviewed,
    newly_rejected: newlyRejected,
    changes,
  };
}
