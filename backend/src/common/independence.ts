/**
 * Règle unique d'indépendance documentaire (lot 1), logique pure.
 *
 * Deux documents sont dépendants (une seule corroboration) s'ils partagent
 * l'éditeur (domaine, à défaut nom de source), l'URL canonique, ou un contenu
 * identique ou quasi identique (détecteur T-4.5). La relation est transitive,
 * donc volontairement prudente : elle peut sous-estimer l'indépendance.
 * Sans URL, il faut un nom de source et un contenu ; sinon le document est
 * « inconnu » et n'est jamais compté.
 * Limite : une reprise traduite ou fortement réécrite n'est pas détectée.
 */
import { findNearDuplicate, normalizeDuplicateText } from '../processing/near-duplicate';

export const INDEPENDENCE_VERSION = 'independence-v2';
const MAX_COMPARED_CHARS = 4000;

export interface IndependenceDocument {
  id: string;
  articleUrl?: string | null;
  sourceUrl?: string | null;
  sourceName?: string | null;
  title?: string | null;
  content?: string | null;
}

export interface IndependenceResult {
  /** Identifiant de groupe par document connu. */
  groupOf: Map<string, string>;
  groupCount: number;
  unknownIds: string[];
}

function parseUrl(doc: IndependenceDocument): { host: string; canonical: string } | null {
  for (const raw of [doc.articleUrl, doc.sourceUrl]) {
    if (!raw) continue;
    try {
      const url = new URL(raw);
      const host = url.hostname.toLowerCase().replace(/^www\./, '');
      if (!host) continue;
      // Les paramètres sont conservés (hors suivi) : ?id=1 et ?id=2 diffèrent.
      for (const key of [...url.searchParams.keys()]) {
        if (/^(utm_|fbclid|gclid)/i.test(key)) url.searchParams.delete(key);
      }
      const path = url.pathname.replace(/\/+$/, '');
      return { host, canonical: `${host}${path}${url.search}` };
    } catch {
      // URL invalide : essayer la suivante.
    }
  }
  return null;
}

export function groupIndependentDocuments(documents: IndependenceDocument[]): IndependenceResult {
  const parent = new Map<string, string>();
  const find = (key: string): string => {
    const p = parent.get(key) ?? key;
    if (p === key) return key;
    const root = find(p);
    parent.set(key, root);
    return root;
  };
  const union = (a: string, b: string) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(rb, ra);
  };

  const unknownIds: string[] = [];
  const known: IndependenceDocument[] = [];
  const firstByKey = new Map<string, string>();
  const link = (key: string, id: string) => {
    const first = firstByKey.get(key);
    if (first) union(first, id);
    else firstByKey.set(key, id);
  };

  const compared: { id: string; title: string | null; contentClean: string }[] = [];
  for (const doc of [...documents].sort((a, b) => a.id.localeCompare(b.id))) {
    const url = parseUrl(doc);
    const name = normalizeDuplicateText(doc.sourceName);
    const hasText = !!normalizeDuplicateText(`${doc.title ?? ''} ${doc.content ?? ''}`);
    // Un nom de source seul, sans URL ni contenu, n'est pas une provenance.
    if (!url && (!name || !hasText)) {
      unknownIds.push(doc.id);
      continue;
    }
    known.push(doc);
    link(url ? `host:${url.host}` : `name:${name}`, doc.id);
    if (url) link(`url:${url.canonical}`, doc.id);

    const title = normalizeDuplicateText(doc.title);
    const content = (doc.content ?? '').slice(0, MAX_COMPARED_CHARS);
    const text = normalizeDuplicateText(content);
    // Contenu court : seule une égalité exacte titre + texte est retenue.
    if (title || text) link(`text:${title}|${text}`, doc.id);

    const candidate = { id: doc.id, title: doc.title ?? null, contentClean: content };
    const match = findNearDuplicate(candidate, compared);
    if (match.of_processed_item_id) union(match.of_processed_item_id, doc.id);
    compared.push(candidate);
  }

  const groupOf = new Map(known.map((d) => [d.id, find(d.id)]));
  return { groupOf, groupCount: new Set(groupOf.values()).size, unknownIds };
}
