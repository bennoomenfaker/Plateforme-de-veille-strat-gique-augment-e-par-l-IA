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

export interface ExclusionTerm {
  term: string;
  severity: ExclusionSeverity;
  note?: string;
}

export interface SynonymGroup {
  canonical: string;
  aliases: string[];
}

export interface CollectionFilterRules {
  /** Expression de requête avancée (ex: `("énergie solaire" OR solar) AND Tunisie -emploi site:reuters.com`). */
  query?: string;
  /** Champs analysés (par défaut : title, summary, content). */
  fields?: SearchField[];
  /** Groupes de mots-clés. */
  required?: string[];
  alternatives?: string[];
  context?: string[];
  priority?: string[];
  synonyms?: SynonymGroup[];
  /** Exclusions typées (STRICT / SOFT / CONTEXTUAL). */
  exclusions?: ExclusionTerm[];
  /** Filtres complémentaires. */
  languages?: string[];
  dateFrom?: string | null;
  dateTo?: string | null;
  documentTypes?: string[];
  allowedDomains?: string[];
  blockedDomains?: string[];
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
  publishedAt?: Date | string | null;
  published_at?: Date | string | null;
}

export interface FilterEvaluationTrace {
  decision: FilterDecision;
  matchedTerms: string[];
  priorityTerms: string[];
  contextTerms: string[];
  excludedTerms: Array<{ term: string; severity: ExclusionSeverity; field: string }>;
  matchedFields: SearchField[];
  rulesTriggered: string[];
  reasons: string[];
  domain: string | null;
  canonicalUrl: string | null;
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

function termInText(haystack: string, rawTerm: string): boolean {
  const needle = normalizeMultilingual(rawTerm);
  if (!haystack || !needle) return false;
  const pattern = needle
    .split(' ')
    .filter(Boolean)
    .map(escapeRegExp)
    .join('\\s+');
  if (!pattern) return false;
  const regex = new RegExp(`(?<![\\p{L}\\p{N}])${pattern}(?![\\p{L}\\p{N}])`, 'gu');
  return regex.test(haystack);
}

// ─── Parser de requêtes style Google Alerts ───────────────────────────────────

type Token =
  | { type: 'AND' | 'OR' | 'NOT' | 'LPAREN' | 'RPAREN' }
  | { type: 'TERM'; value: string; exact: boolean; negated: boolean }
  | { type: 'SITE'; value: string; negated: boolean };

type AstNode =
  | { type: 'AND' | 'OR'; left: AstNode; right: AstNode }
  | { type: 'NOT'; operand: AstNode }
  | { type: 'TERM'; value: string; exact: boolean };

export interface ParsedAdvancedQuery {
  ast: AstNode | null;
  includedSites: string[];
  excludedSites: string[];
  inlineExclusions: string[];
  positiveTerms: string[];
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
      if (phrase.trim()) {
        tokens.push({ type: 'TERM', value: phrase.trim(), exact: true, negated });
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

  if (!raw) {
    return { ast: null, includedSites, excludedSites, inlineExclusions, positiveTerms, raw };
  }

  const rawTokens = tokenizeQuery(raw);
  const exprTokens: Token[] = [];

  for (const tok of rawTokens) {
    if (tok.type === 'SITE') {
      if (tok.negated) excludedSites.push(tok.value);
      else includedSites.push(tok.value);
    } else if (tok.type === 'TERM' && tok.negated) {
      inlineExclusions.push(tok.value);
    } else {
      if (tok.type === 'TERM') positiveTerms.push(tok.value);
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
    if (tok.type === 'TERM') {
      consume();
      return { type: 'TERM', value: tok.value, exact: tok.exact };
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
): boolean {
  if (node.type === 'NOT') {
    const tempTerms = new Set<string>();
    const tempFields = new Set<SearchField>();
    return !evaluateAst(node.operand, fieldsMap, synonyms, tempTerms, tempFields);
  }
  if (node.type === 'AND') {
    const leftOk = evaluateAst(node.left, fieldsMap, synonyms, matchedTerms, matchedFields);
    if (!leftOk) return false;
    return evaluateAst(node.right, fieldsMap, synonyms, matchedTerms, matchedFields);
  }
  if (node.type === 'OR') {
    const leftOk = evaluateAst(node.left, fieldsMap, synonyms, matchedTerms, matchedFields);
    const rightOk = evaluateAst(node.right, fieldsMap, synonyms, matchedTerms, matchedFields);
    return leftOk || rightOk;
  }

  if (node.type !== 'TERM') return false;

  // TERM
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

  if (parsed.ast) localFilters.push('query_ast');
  if (parsed.includedSites.length || rules.allowedDomains?.length) {
    localFilters.push('domain_whitelist');
  }
  if (parsed.excludedSites.length || rules.blockedDomains?.length) {
    localFilters.push('domain_blacklist');
  }
  if (rules.required?.length) localFilters.push('required_keywords');
  if (rules.alternatives?.length) localFilters.push('alternative_keywords');
  if (rules.context?.length) localFilters.push('context_keywords');
  if (rules.priority?.length) localFilters.push('priority_keywords');
  if (parsed.inlineExclusions.length || rules.exclusions?.length) {
    localFilters.push('exclusions');
  }
  if (rules.languages?.length) localFilters.push('language');
  if (rules.dateFrom || rules.dateTo) localFilters.push('date_range_utc');
  if (rules.documentTypes?.length) localFilters.push('document_type');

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

  // API REST : peut transmettre une requête texte simplifiée si souhaité.
  const simplifiedApiQuery =
    parsed.positiveTerms.length > 0 ? parsed.positiveTerms.join(' ') : null;
  if (parsed.ast) {
    warnings.push(
      'Requête API simplifiée en termes positifs ; les opérateurs booléens, synonymes et exclusions sont garantis par le post-filtrage VeilleAI.',
    );
  }
  return {
    connector: type,
    nativeQuerySupported: Boolean(simplifiedApiQuery),
    postFilterRequired: localFilters.length > 0,
    appliedNativeQuery: simplifiedApiQuery,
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

  const synonyms = rules.synonyms || [];
  const rawUrl = item.article_url || item.url || item.source_url || null;
  const canonicalUrl = canonicalizeCollectionUrl(rawUrl);
  const domain = extractDomain(rawUrl);

  const matchedTerms = new Set<string>();
  const priorityTerms = new Set<string>();
  const contextTerms = new Set<string>();
  const matchedFields = new Set<SearchField>();
  const excludedTerms: Array<{
    term: string;
    severity: ExclusionSeverity;
    field: string;
  }> = [];
  const rulesTriggered: string[] = [];
  const reasons: string[] = [];

  let decision: FilterDecision = 'KEEP';
  const promote = (next: FilterDecision) => {
    if (next === 'REJECT') decision = 'REJECT';
    else if (next === 'REVIEW' && decision === 'KEEP') decision = 'REVIEW';
  };

  const parsed = parseAdvancedQuery(rules.query);

  // 1. Listes blanches et noires de domaines (+ site: / -site:)
  const whitelist = [
    ...(rules.allowedDomains || []),
    ...parsed.includedSites,
  ].filter(Boolean);
  const blacklist = [
    ...(rules.blockedDomains || []),
    ...parsed.excludedSites,
  ].filter(Boolean);

  if (blacklist.length > 0 && blacklist.some((d) => domainMatches(domain, d))) {
    rulesTriggered.push('DOMAIN_BLACKLIST');
    reasons.push(`Domaine bloqué (${domain}) par la liste noire / -site:.`);
    promote('REJECT');
  }
  if (whitelist.length > 0 && !whitelist.some((d) => domainMatches(domain, d))) {
    rulesTriggered.push('DOMAIN_WHITELIST');
    reasons.push(
      `Domaine (${domain || 'inconnu'}) absent de la liste blanche / site: (${whitelist.join(', ')}).`,
    );
    promote('REJECT');
  }

  // 2. Filtre de langue
  if (rules.languages && rules.languages.length > 0) {
    const allowedLangs = rules.languages.map((l) => l.trim().toLowerCase()).filter(Boolean);
    const docLang = (item.language || '').trim().toLowerCase();
    if (docLang && !allowedLangs.includes(docLang)) {
      rulesTriggered.push('LANGUAGE_FILTER');
      reasons.push(`Langue "${docLang}" hors des langues cibles (${allowedLangs.join(', ')}).`);
      promote('REJECT');
    } else if (!docLang) {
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

  // 5. Requête avancée (AST AND / OR / NOT / "...")
  if (parsed.ast) {
    const astOk = evaluateAst(
      parsed.ast,
      fieldsMap,
      synonyms,
      matchedTerms,
      matchedFields,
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

  // 6. Groupes de mots-clés : required, alternatives, context, priority
  const matchGroup = (terms: string[] | undefined): string[] => {
    const hits: string[] = [];
    for (const term of terms || []) {
      const variants = expandWithSynonyms(term, synonyms);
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

  if (rules.required && rules.required.length > 0) {
    const hits = matchGroup(rules.required);
    if (hits.length === rules.required.length) {
      rulesTriggered.push('REQUIRED_ALL_MATCH');
      reasons.push(`Tous les mots-clés obligatoires trouvés (${hits.join(', ')}).`);
    } else if (hits.length > 0) {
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

  if (rules.alternatives && rules.alternatives.length > 0) {
    const hits = matchGroup(rules.alternatives);
    if (hits.length > 0) {
      rulesTriggered.push('ALTERNATIVES_MATCH');
      reasons.push(`Terme(s) alternatif(s) détecté(s) : ${hits.join(', ')}.`);
    } else {
      rulesTriggered.push('ALTERNATIVES_MISSING');
      reasons.push(`Aucune alternative trouvée (${rules.alternatives.join(' | ')}).`);
      promote('REJECT');
    }
  }

  if (rules.priority && rules.priority.length > 0) {
    const hits = matchGroup(rules.priority);
    if (hits.length > 0) {
      hits.forEach((h) => priorityTerms.add(h));
      rulesTriggered.push('PRIORITY_MATCH');
      reasons.push(`Terme(s) prioritaire(s) détecté(s) : ${hits.join(', ')}.`);
    }
  }

  if (rules.context && rules.context.length > 0) {
    const hits = matchGroup(rules.context);
    if (hits.length > 0) {
      hits.forEach((h) => contextTerms.add(h));
      rulesTriggered.push('CONTEXT_MATCH');
      reasons.push(`Terme(s) de contexte présent(s) : ${hits.join(', ')}.`);
    }
  }

  // 7. Exclusions typées : STRICT (REJECT), SOFT (REVIEW), CONTEXTUAL (REVIEW)
  const allExclusions: ExclusionTerm[] = [
    ...parsed.inlineExclusions.map((term) => ({ term, severity: 'STRICT' as const })),
    ...(rules.exclusions || []),
  ];

  for (const ex of allExclusions) {
    if (!ex?.term?.trim()) continue;
    for (const f of fieldsMap) {
      if (termInText(f.text, ex.term)) {
        excludedTerms.push({ term: ex.term, severity: ex.severity, field: f.field });
        if (ex.severity === 'STRICT') {
          rulesTriggered.push('EXCLUSION_STRICT');
          reasons.push(`Exclusion stricte déclenchée : "${ex.term}" (champ ${f.field}).`);
          promote('REJECT');
        } else if (ex.severity === 'SOFT') {
          rulesTriggered.push('EXCLUSION_SOFT');
          reasons.push(`Exclusion souple "${ex.term}" (champ ${f.field}) : vérification requise.`);
          promote('REVIEW');
        } else {
          rulesTriggered.push('EXCLUSION_CONTEXTUAL');
          reasons.push(
            `Exclusion contextuelle "${ex.term}" (champ ${f.field})${
              priorityTerms.size > 0 ? ' malgré un terme prioritaire' : ''
            } : revue humaine conseillée.`,
          );
          promote('REVIEW');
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
    excludedTerms,
    matchedFields: Array.from(matchedFields),
    rulesTriggered: [...new Set(rulesTriggered)],
    reasons,
    domain,
    canonicalUrl,
  };
}
