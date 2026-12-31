/**
 * Constructeur de requêtes avancées (style Google Alerts), gestion des
 * exclusions (STRICT / SOFT / CONTEXTUAL), synonymes, simulation et historique
 * de filtrage pour un plan de collecte.
 */
import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { collectionFilterService, formatApiError } from '../../services/api';

type ExclusionSeverity = 'STRICT' | 'SOFT' | 'CONTEXTUAL';
type FilterGroupName =
  | 'required'
  | 'alternatives'
  | 'context'
  | 'priority'
  | 'exactPhrases'
  | 'exclusions'
  | 'synonyms';

interface ExclusionEntry {
  term: string;
  severity: ExclusionSeverity;
  note?: string;
  contextTerms?: string[];
  unlessContext?: string[];
  strictWhenContextMatched?: boolean;
}

interface SynonymEntry {
  canonical: string;
  aliases: string;
}

const DECISION_STYLE: Record<string, { color: string; bg: string; label: string }> = {
  KEEP: { color: 'var(--va-success)', bg: 'rgba(16,185,129,0.12)', label: 'Retenu (KEEP)' },
  REVIEW: { color: 'var(--va-warning)', bg: 'rgba(245,158,11,0.12)', label: 'À vérifier (REVIEW)' },
  REJECT: { color: 'var(--va-danger)', bg: 'rgba(239,68,68,0.12)', label: 'Rejeté (REJECT)' },
};

const cardStyle: React.CSSProperties = {
  background: 'var(--va-surface)',
  border: '1px solid var(--va-border)',
  borderRadius: '1rem',
};

const inputStyle: React.CSSProperties = {
  background: 'var(--va-surface-sunken)',
  border: '1px solid var(--va-border)',
  color: 'var(--va-text)',
  borderRadius: '0.5rem',
  padding: '0.5rem 0.75rem',
  fontSize: '0.8125rem',
  outline: 'none',
  width: '100%',
};

function splitCsv(val: string): string[] {
  return val
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export default function FilterRulesSimulatorPanel({ planId }: { planId: string }) {
  const queryClient = useQueryClient();
  const [query, setQuery] = useState('');
  const [required, setRequired] = useState('');
  const [alternatives, setAlternatives] = useState('');
  const [context, setContext] = useState('');
  const [contextLogic, setContextLogic] = useState<'NONE' | 'OR' | 'AND'>('NONE');
  const [priority, setPriority] = useState('');
  const [exactPhrases, setExactPhrases] = useState('');
  const [exactPhrasesLogic, setExactPhrasesLogic] = useState<'AND' | 'OR'>('OR');
  const [languages, setLanguages] = useState('');
  const [documentTypes, setDocumentTypes] = useState('');
  const [authors, setAuthors] = useState('');
  const [publishers, setPublishers] = useState('');
  const [geographies, setGeographies] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [allowedDomains, setAllowedDomains] = useState('');
  const [blockedDomains, setBlockedDomains] = useState('');
  const [exclusions, setExclusions] = useState<ExclusionEntry[]>([]);
  const [newExclusionTerm, setNewExclusionTerm] = useState('');
  const [newExclusionSeverity, setNewExclusionSeverity] = useState<ExclusionSeverity>('STRICT');
  const [newExclusionContext, setNewExclusionContext] = useState('');
  const [newExclusionUnless, setNewExclusionUnless] = useState('');
  const [newExclusionStrict, setNewExclusionStrict] = useState(false);
  const [editingExclusionIndex, setEditingExclusionIndex] = useState<number | null>(null);
  const [synonyms, setSynonyms] = useState<SynonymEntry[]>([]);
  const [newSynCanon, setNewSynCanon] = useState('');
  const [newSynAliases, setNewSynAliases] = useState('');
  const [editingSynonymIndex, setEditingSynonymIndex] = useState<number | null>(null);
  const [fields, setFields] = useState<string[]>(['title', 'summary', 'content']);
  const [enabledGroups, setEnabledGroups] = useState<Partial<Record<FilterGroupName, boolean>>>({});
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [simResult, setSimResult] = useState<any | null>(null);
  const [compareResult, setCompareResult] = useState<any | null>(null);
  const [showCatalog, setShowCatalog] = useState(false);

  const {
    data: rulesData,
    isLoading: rulesLoading,
    error: rulesError,
    refetch: refetchRules,
  } = useQuery({
    queryKey: ['plan-filter-rules', planId],
    queryFn: () => collectionFilterService.getRules(planId).then((r) => r.data),
    enabled: !!planId,
  });

  const { data: historyData, error: historyError } = useQuery({
    queryKey: ['plan-filter-history', planId],
    queryFn: () => collectionFilterService.getHistory(planId).then((r) => r.data),
    enabled: !!planId,
  });

  const {
    data: versionsData,
    error: versionsError,
    refetch: refetchVersions,
  } = useQuery({
    queryKey: ['plan-filter-versions', planId],
    queryFn: () => collectionFilterService.getVersions(planId).then((r) => r.data),
    enabled: !!planId,
  });

  const { data: catalogData } = useQuery({
    queryKey: ['external-sources-catalog'],
    queryFn: () => collectionFilterService.getExternalSourcesCatalog().then((r) => r.data),
    enabled: showCatalog,
  });

  useEffect(() => {
    const r = rulesData?.rules;
    if (!r) return;
    setQuery(r.query || '');
    setRequired((r.required || []).join(', '));
    setAlternatives((r.alternatives || []).join(', '));
    setContext((r.context || []).join(', '));
    setContextLogic(r.contextLogic || 'NONE');
    setPriority((r.priority || []).join(', '));
    setExactPhrases((r.exactPhrases || []).join(', '));
    setExactPhrasesLogic(r.exactPhrasesLogic || 'OR');
    setLanguages((r.languages || []).join(', '));
    setDocumentTypes((r.documentTypes || []).join(', '));
    setAuthors((r.authors || []).join(', '));
    setPublishers((r.publishers || []).join(', '));
    setGeographies((r.geographies || []).join(', '));
    setDateFrom(r.dateFrom || '');
    setDateTo(r.dateTo || '');
    setAllowedDomains((r.allowedDomains || []).join(', '));
    setBlockedDomains((r.blockedDomains || []).join(', '));
    setExclusions(Array.isArray(r.exclusions) ? r.exclusions : []);
    setEnabledGroups(r.enabledGroups || {});
    setSynonyms(
      Array.isArray(r.synonyms)
        ? r.synonyms.map((g: any) => ({ canonical: g.canonical, aliases: (g.aliases || []).join(', ') }))
        : [],
    );
    if (Array.isArray(r.fields) && r.fields.length) setFields(r.fields);
  }, [rulesData]);

  const buildPayload = () => ({
    query,
    fields,
    required: splitCsv(required),
    alternatives: splitCsv(alternatives),
    context: splitCsv(context),
    contextLogic,
    priority: splitCsv(priority),
    exactPhrases: splitCsv(exactPhrases),
    exactPhrasesLogic,
    languages: splitCsv(languages),
    documentTypes: splitCsv(documentTypes),
    authors: splitCsv(authors),
    publishers: splitCsv(publishers),
    geographies: splitCsv(geographies),
    dateFrom: dateFrom || null,
    dateTo: dateTo || null,
    allowedDomains: splitCsv(allowedDomains),
    blockedDomains: splitCsv(blockedDomains),
    exclusions,
    enabledGroups,
    synonyms: synonyms
      .filter((s) => s.canonical.trim())
      .map((s) => ({ canonical: s.canonical.trim(), aliases: splitCsv(s.aliases) })),
  });

  const saveMutation = useMutation({
    mutationFn: () => collectionFilterService.saveRules(planId, buildPayload()),
    onSuccess: () => {
      setNotice({ type: 'ok', text: 'Règles de filtrage enregistrées pour ce plan.' });
      queryClient.invalidateQueries({ queryKey: ['plan-filter-rules', planId] });
      queryClient.invalidateQueries({ queryKey: ['plan-filter-versions', planId] });
      setTimeout(() => setNotice(null), 4000);
    },
    onError: (err) => setNotice({ type: 'err', text: formatApiError(err, 'Erreur lors de la sauvegarde.') }),
  });

  const simMutation = useMutation({
    mutationFn: () => collectionFilterService.simulate(planId, buildPayload(), 200),
    onSuccess: (res) => {
      setSimResult(res.data);
      setNotice({ type: 'ok', text: `Simulation effectuée sur ${res.data?.total_evaluated ?? 0} document(s).` });
    },
    onError: (err) => setNotice({ type: 'err', text: formatApiError(err, 'Échec de la simulation.') }),
  });

  const compareMutation = useMutation({
    // Avant = règles actuellement enregistrées (le backend retombe sur les règles
    // sauvegardées quand beforeRules est absent), Après = brouillon courant du formulaire.
    mutationFn: () => collectionFilterService.compare(planId, undefined, buildPayload(), 200),
    onSuccess: (res) => {
      setCompareResult(res.data);
      const changed = res.data?.comparison?.changed_count ?? 0;
      setNotice({
        type: 'ok',
        text: `Comparaison avant/après effectuée : ${changed} décision(s) modifiée(s) sur ${res.data?.comparison?.total_evaluated ?? 0} document(s).`,
      });
    },
    onError: (err) => setNotice({ type: 'err', text: formatApiError(err, 'Échec de la comparaison des simulations.') }),
  });

  const toggleField = (f: string) => {
    setFields((prev) =>
      prev.includes(f) ? (prev.length > 1 ? prev.filter((x) => x !== f) : prev) : [...prev, f],
    );
  };

  const saveExclusion = () => {
    if (!newExclusionTerm.trim()) return;
    const exclusion: ExclusionEntry = {
      term: newExclusionTerm.trim(),
      severity: newExclusionSeverity,
      ...(newExclusionSeverity === 'CONTEXTUAL'
        ? {
            contextTerms: splitCsv(newExclusionContext),
            unlessContext: splitCsv(newExclusionUnless),
            strictWhenContextMatched: newExclusionStrict,
          }
        : {}),
    };
    setExclusions((current) => {
      if (editingExclusionIndex === null) return [...current, exclusion];
      return current.map((entry, index) => index === editingExclusionIndex ? exclusion : entry);
    });
    setEditingExclusionIndex(null);
    setNewExclusionTerm('');
    setNewExclusionSeverity('STRICT');
    setNewExclusionContext('');
    setNewExclusionUnless('');
    setNewExclusionStrict(false);
  };

  const editExclusion = (entry: ExclusionEntry, index: number) => {
    setNewExclusionTerm(entry.term);
    setNewExclusionSeverity(entry.severity);
    setNewExclusionContext((entry.contextTerms || []).join(', '));
    setNewExclusionUnless((entry.unlessContext || []).join(', '));
    setNewExclusionStrict(entry.strictWhenContextMatched === true);
    setEditingExclusionIndex(index);
  };

  const saveSynonym = () => {
    if (!newSynCanon.trim()) return;
    const synonym = { canonical: newSynCanon.trim(), aliases: newSynAliases };
    setSynonyms((current) => {
      if (editingSynonymIndex === null) return [...current, synonym];
      return current.map((entry, index) => index === editingSynonymIndex ? synonym : entry);
    });
    setEditingSynonymIndex(null);
    setNewSynCanon('');
    setNewSynAliases('');
  };

  return (
    <div className="space-y-6">
      {rulesLoading && (
        <p className="text-xs py-3 text-center" style={{ color: 'var(--va-text-secondary)' }} role="status">
          Chargement des règles du plan…
        </p>
      )}
      {rulesError && (
        <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-lg text-xs"
          style={{ background: 'rgba(239,68,68,0.1)', color: 'var(--va-danger)' }} role="alert">
          <span>{formatApiError(rulesError, 'Impossible de charger les règles du plan.')}</span>
          <button type="button" onClick={() => refetchRules()} className="underline">Réessayer</button>
        </div>
      )}

      {/* Constructeur de requêtes */}
      <div style={cardStyle} className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-white">Requête avancée (style Google Alerts)</h2>
            <p className="text-xs mt-0.5" style={{ color: 'var(--va-text-secondary)' }}>
              Supporte <code className="text-[var(--va-text-secondary)]">AND</code>, <code className="text-[var(--va-text-secondary)]">OR</code>, <code className="text-[var(--va-text-secondary)]">NOT</code>, <code className="text-[var(--va-text-secondary)]">&quot;expression exacte&quot;</code>, <code className="text-[var(--va-text-secondary)]">-exclusion</code>, <code className="text-[var(--va-text-secondary)]">site:domaine.com</code>, multilingue FR/EN/AR.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowCatalog((v) => !v)}
            className="text-xs px-3 py-1.5 rounded-lg border cursor-pointer"
            style={{ borderColor: 'var(--va-border-strong)', color: 'var(--va-accent-text)', background: 'rgba(165,119,255,0.08)' }}
          >
            {showCatalog ? 'Masquer catalogue API' : 'Sources & API externes'}
          </button>
        </div>

        <textarea
          rows={2}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          style={inputStyle}
          placeholder='Ex: ("énergie solaire" OR solar OR الطاقة) AND Tunisie -emploi site:reuters.com'
        />

        {/* Champs recherchés */}
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <span className="font-semibold" style={{ color: 'var(--va-text-secondary)' }}>Champs analysés :</span>
          {[
            { key: 'title', label: 'Titre' },
            { key: 'summary', label: 'Résumé' },
            { key: 'content', label: 'Contenu' },
          ].map((f) => (
            <label key={f.key} className="flex items-center gap-1.5 text-[var(--va-text)] cursor-pointer">
              <input type="checkbox" checked={fields.includes(f.key)} onChange={() => toggleField(f.key)} />
              {f.label}
            </label>
          ))}
        </div>

        {/* Groupes de mots-clés */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="md:col-span-2 p-3 rounded-lg" style={{ background: 'var(--va-surface-sunken)', border: '1px solid var(--va-border)' }}>
            <p className="text-[11px] font-semibold text-[var(--va-text)] mb-2">Activer ou désactiver les groupes</p>
            <div className="flex flex-wrap gap-x-4 gap-y-2">
              {([
                ['required', 'Obligatoires'],
                ['alternatives', 'Alternatives'],
                ['context', 'Contexte'],
                ['priority', 'Prioritaires'],
                ['exactPhrases', 'Expressions exactes'],
                ['exclusions', 'Exclusions'],
                ['synonyms', 'Synonymes'],
              ] as Array<[FilterGroupName, string]>).map(([key, label]) => (
                <label key={key} className="flex items-center gap-1.5 text-xs text-[var(--va-text)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={enabledGroups[key] !== false}
                    onChange={(e) => setEnabledGroups((current) => ({ ...current, [key]: e.target.checked }))}
                  />
                  {label}
                </label>
              ))}
            </div>
          </div>
          <div>
            <label className="block text-[11px] font-semibold mb-1 text-[var(--va-text)]">Obligatoires (virgules)</label>
            <input value={required} onChange={(e) => setRequired(e.target.value)} style={inputStyle} placeholder="solaire, photovoltaïque" />
          </div>
          <div>
            <label className="block text-[11px] font-semibold mb-1 text-[var(--va-text)]">Alternatives (OR)</label>
            <input value={alternatives} onChange={(e) => setAlternatives(e.target.value)} style={inputStyle} placeholder="batterie, stockage" />
          </div>
          <div>
            <label className="block text-[11px] font-semibold mb-1 text-[var(--va-text)]">Contexte</label>
            <input value={context} onChange={(e) => setContext(e.target.value)} style={inputStyle} placeholder="transition, décarbonation" />
            <select value={contextLogic} onChange={(e) => setContextLogic(e.target.value as 'NONE' | 'OR' | 'AND')} style={{ ...inputStyle, marginTop: '0.5rem' }}>
              <option value="NONE">Informatif (n’impose pas de correspondance)</option>
              <option value="OR">Au moins un terme de contexte</option>
              <option value="AND">Tous les termes de contexte</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-semibold mb-1 text-[var(--va-text)]">Prioritaires</label>
            <input value={priority} onChange={(e) => setPriority(e.target.value)} style={inputStyle} placeholder="appel d'offres, décret" />
          </div>
          <div>
            <label className="block text-[11px] font-semibold mb-1 text-[var(--va-text)]">Expressions exactes (virgules)</label>
            <input value={exactPhrases} onChange={(e) => setExactPhrases(e.target.value)} style={inputStyle} placeholder="énergie solaire, appel d'offres" />
          </div>
          <div>
            <label className="block text-[11px] font-semibold mb-1 text-[var(--va-text)]">Logique des expressions exactes</label>
            <select value={exactPhrasesLogic} onChange={(e) => setExactPhrasesLogic(e.target.value as 'AND' | 'OR')} style={inputStyle}>
              <option value="OR">Au moins une expression (OR)</option>
              <option value="AND">Toutes les expressions (AND)</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-semibold mb-1 text-[var(--va-text)]">Langues (ISO, virgules)</label>
            <input value={languages} onChange={(e) => setLanguages(e.target.value)} style={inputStyle} placeholder="fr, en, ar" />
          </div>
          <div>
            <label className="block text-[11px] font-semibold mb-1 text-[var(--va-text)]">Types documentaires</label>
            <input value={documentTypes} onChange={(e) => setDocumentTypes(e.target.value)} style={inputStyle} placeholder="ARTICLE, REPORT, REGULATION" />
          </div>
          <div>
            <label className="block text-[11px] font-semibold mb-1 text-[var(--va-text)]">Auteurs ciblés</label>
            <input value={authors} onChange={(e) => setAuthors(e.target.value)} style={inputStyle} placeholder="Nom d’auteur, autre auteur" />
          </div>
          <div>
            <label className="block text-[11px] font-semibold mb-1 text-[var(--va-text)]">Éditeurs ciblés</label>
            <input value={publishers} onChange={(e) => setPublishers(e.target.value)} style={inputStyle} placeholder="Reuters, Commission européenne" />
          </div>
          <div>
            <label className="block text-[11px] font-semibold mb-1 text-[var(--va-text)]">Zones géographiques</label>
            <input value={geographies} onChange={(e) => setGeographies(e.target.value)} style={inputStyle} placeholder="Tunisie, Maghreb" />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[11px] font-semibold mb-1 text-[var(--va-text)]">Depuis (UTC)</label>
              <input type="date" value={dateFrom ? dateFrom.slice(0, 10) : ''} onChange={(e) => setDateFrom(e.target.value ? `${e.target.value}T00:00:00.000Z` : '')} style={inputStyle} />
            </div>
            <div>
              <label className="block text-[11px] font-semibold mb-1 text-[var(--va-text)]">Jusqu'au (UTC)</label>
              <input type="date" value={dateTo ? dateTo.slice(0, 10) : ''} onChange={(e) => setDateTo(e.target.value ? `${e.target.value}T23:59:59.999Z` : '')} style={inputStyle} />
            </div>
          </div>
          <div>
            <label className="block text-[11px] font-semibold mb-1 text-[var(--va-text)]">Liste blanche domaines</label>
            <input value={allowedDomains} onChange={(e) => setAllowedDomains(e.target.value)} style={inputStyle} placeholder="reuters.com, eur-lex.europa.eu" />
          </div>
          <div>
            <label className="block text-[11px] font-semibold mb-1 text-[var(--va-text)]">Liste noire domaines</label>
            <input value={blockedDomains} onChange={(e) => setBlockedDomains(e.target.value)} style={inputStyle} placeholder="spam.example" />
          </div>
        </div>

        {/* Exclusions typées */}
        <div className="p-3 rounded-lg space-y-2" style={{ background: 'var(--va-surface-sunken)', border: '1px solid var(--va-border)' }}>
          <p className="text-xs font-semibold text-white">Exclusions typées (STRICT / SOFT / CONTEXTUAL)</p>
          <div className="flex flex-wrap gap-2">
            <input
              value={newExclusionTerm}
              onChange={(e) => setNewExclusionTerm(e.target.value)}
              placeholder="Terme à exclure…"
              style={{ ...inputStyle, flex: 1, minWidth: '160px' }}
            />
            <select
              value={newExclusionSeverity}
              onChange={(e) => setNewExclusionSeverity(e.target.value as ExclusionSeverity)}
              style={{ ...inputStyle, width: 'auto' }}
            >
              <option value="STRICT">Stricte (REJECT)</option>
              <option value="SOFT">Souple (REVIEW)</option>
              <option value="CONTEXTUAL">Contextuelle (REVIEW)</option>
            </select>
            {newExclusionSeverity === 'CONTEXTUAL' && (
              <>
                <input
                  value={newExclusionContext}
                  onChange={(e) => setNewExclusionContext(e.target.value)}
                  placeholder="Contexte déclencheur (virgules)"
                  style={{ ...inputStyle, minWidth: '180px', flex: 1 }}
                />
                <input
                  value={newExclusionUnless}
                  onChange={(e) => setNewExclusionUnless(e.target.value)}
                  placeholder="Contexte protecteur (virgules)"
                  style={{ ...inputStyle, minWidth: '180px', flex: 1 }}
                />
                <label className="flex items-center gap-1.5 text-xs text-[var(--va-text)]">
                  <input type="checkbox" checked={newExclusionStrict} onChange={(e) => setNewExclusionStrict(e.target.checked)} />
                  Rejeter si contexte déclencheur trouvé
                </label>
              </>
            )}
            <button
              type="button"
              onClick={saveExclusion}
              className="text-xs font-semibold px-3 py-1.5 rounded-lg cursor-pointer"
              style={{ background: '#A577FF', color: 'white' }}
            >
              {editingExclusionIndex === null ? 'Ajouter' : 'Enregistrer la modification'}
            </button>
          </div>
          {exclusions.length > 0 && (
            <div className="space-y-1.5 pt-1">
              {exclusions.map((ex, i) => (
                <div key={`${ex.term}-${i}`} className="flex flex-wrap items-center justify-between gap-2 text-[11px] px-3 py-2 rounded-lg"
                  style={{ background: ex.severity === 'STRICT' ? 'rgba(239,68,68,0.1)' : 'rgba(245,158,11,0.1)', color: ex.severity === 'STRICT' ? 'var(--va-danger)' : 'var(--va-warning)' }}>
                  <span>
                    {ex.term} ({ex.severity})
                    {ex.contextTerms?.length ? ` · si ${ex.contextTerms.join(', ')}` : ''}
                    {ex.unlessContext?.length ? ` · sauf ${ex.unlessContext.join(', ')}` : ''}
                  </span>
                  <span className="flex gap-2">
                    <button type="button" onClick={() => editExclusion(ex, i)} className="underline">Modifier</button>
                    <button type="button" onClick={() => setExclusions((prev) => prev.filter((_, idx) => idx !== i))} className="underline">Supprimer</button>
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Synonymes / acronymes */}
        <div className="p-3 rounded-lg space-y-2" style={{ background: 'var(--va-surface-sunken)', border: '1px solid var(--va-border)' }}>
          <p className="text-xs font-semibold text-white">Synonymes, acronymes et variantes (FR/EN/AR)</p>
          <div className="flex flex-wrap gap-2">
            <input
              value={newSynCanon}
              onChange={(e) => setNewSynCanon(e.target.value)}
              placeholder="Terme principal (ex: solar)"
              style={{ ...inputStyle, flex: 1, minWidth: '150px' }}
            />
            <input
              value={newSynAliases}
              onChange={(e) => setNewSynAliases(e.target.value)}
              placeholder="Alias séparés par virgules (ex: photovoltaïque, PV, الطاقة الشمسية)"
              style={{ ...inputStyle, flex: 2, minWidth: '200px' }}
            />
            <button
              type="button"
              onClick={saveSynonym}
              className="text-xs font-semibold px-3 py-1.5 rounded-lg cursor-pointer"
              style={{ background: '#A577FF', color: 'white' }}
            >
              {editingSynonymIndex === null ? 'Ajouter' : 'Enregistrer la modification'}
            </button>
          </div>
          {synonyms.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {synonyms.map((s, i) => (
                <span key={`${s.canonical}-${i}`} className="text-[11px] px-2.5 py-0.5 rounded-full flex items-center gap-1.5"
                  style={{ background: 'rgba(165,119,255,0.14)', color: 'var(--va-accent-text)' }}>
                  <span>{s.canonical} = {s.aliases || '—'}</span>
                  <button type="button" onClick={() => { setNewSynCanon(s.canonical); setNewSynAliases(s.aliases); setEditingSynonymIndex(i); }} className="cursor-pointer underline">Modifier</button>
                  <button type="button" onClick={() => setSynonyms((prev) => prev.filter((_, idx) => idx !== i))} className="cursor-pointer underline">Supprimer</button>
                </span>
              ))}
            </div>
          )}
        </div>

        {/* Adaptation connecteurs */}
        {Array.isArray(rulesData?.connector_adaptations) && rulesData.connector_adaptations.length > 0 && (
          <div className="p-3 rounded-lg space-y-1 text-xs" style={{ background: 'var(--va-surface-sunken)', border: '1px solid var(--va-border)', color: 'var(--va-text-secondary)' }}>
            <p className="font-semibold text-[var(--va-text)] mb-1">Capacités réelles des connecteurs du plan :</p>
            {rulesData.connector_adaptations.map((a: any) => (
              <p key={a.connector}>
                <strong className="text-[var(--va-text-secondary)]">{a.connector}</strong> — requête native : {a.nativeQuerySupported ? 'oui (simplifiée)' : 'non'} · post-filtrage local : {a.postFilterRequired ? 'actif' : 'non requis'}
                {a.warnings?.[0] ? ` · ${a.warnings[0]}` : ''}
              </p>
            ))}
          </div>
        )}

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={saveMutation.isPending || rulesLoading || !!rulesError}
            onClick={() => saveMutation.mutate()}
            className="text-xs font-semibold px-4 py-2 rounded-lg cursor-pointer disabled:opacity-50"
            style={{ background: '#A577FF', color: 'white' }}
          >
            {saveMutation.isPending ? 'Enregistrement…' : 'Enregistrer les règles'}
          </button>
          <button
            type="button"
            disabled={simMutation.isPending || rulesLoading || !!rulesError}
            onClick={() => simMutation.mutate()}
            className="text-xs font-semibold px-4 py-2 rounded-lg border cursor-pointer disabled:opacity-50"
            style={{ background: 'rgba(16,185,129,0.1)', color: 'var(--va-success)', borderColor: 'rgba(16,185,129,0.3)' }}
          >
            {simMutation.isPending ? 'Simulation…' : 'Simuler sur les documents collectés'}
          </button>
          <button
            type="button"
            disabled={compareMutation.isPending || rulesLoading || !!rulesError}
            onClick={() => compareMutation.mutate()}
            className="text-xs font-semibold px-4 py-2 rounded-lg border cursor-pointer disabled:opacity-50"
            style={{ background: 'rgba(165,119,255,0.1)', color: 'var(--va-accent-text)', borderColor: 'rgba(165,119,255,0.3)' }}
            title="Compare les règles enregistrées (avant) au brouillon courant (après) sur les mêmes documents"
          >
            {compareMutation.isPending ? 'Comparaison…' : 'Comparer avant / après'}
          </button>
        </div>

        {notice && (
          <p className="text-xs px-3 py-2 rounded-lg"
            style={{
              background: notice.type === 'err' ? 'rgba(239,68,68,0.1)' : 'rgba(16,185,129,0.1)',
              color: notice.type === 'err' ? 'var(--va-danger)' : 'var(--va-success)',
            }}>
            {notice.text}
          </p>
        )}
      </div>

      {/* Catalogue sources externes */}
      {showCatalog && Array.isArray(catalogData) && (
        <div style={cardStyle} className="p-5 space-y-3">
          <h3 className="text-sm font-bold text-white">Catalogue vérifié des API & sources externes</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {catalogData.map((s: any) => (
              <div key={s.id} className="p-3 rounded-lg border text-xs space-y-1" style={{ background: 'var(--va-surface-sunken)', borderColor: 'var(--va-border)' }}>
                <div className="flex items-center justify-between gap-2">
                  <strong className="text-white">{s.name}</strong>
                  <span className="text-[10px] px-2 py-0.5 rounded-full" style={{ background: 'rgba(165,119,255,0.12)', color: 'var(--va-accent-text)' }}>
                    {s.recommendedConnector}
                  </span>
                </div>
                <p style={{ color: 'var(--va-text-secondary)' }}><strong>API publique officielle :</strong> {s.hasOfficialPublicApi ? 'Oui' : 'Non'} · {s.costAndQuota}</p>
                <p style={{ color: 'var(--va-text)' }}>{s.integrationNote}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Résultats de simulation */}
      {simResult && (
        <div style={cardStyle} className="p-5 space-y-4">
          <h3 className="text-sm font-bold text-white">Résultats de la simulation ({simResult.total_evaluated} document(s))</h3>
          <div className="grid grid-cols-3 gap-3">
            <div className="p-3 rounded-lg text-center" style={{ background: 'rgba(16,185,129,0.1)' }}>
              <p className="text-xl font-bold" style={{ color: 'var(--va-success)' }}>{simResult.counts?.KEEP ?? 0}</p>
              <p className="text-[11px] text-[var(--va-text)]">Retenus (KEEP)</p>
            </div>
            <div className="p-3 rounded-lg text-center" style={{ background: 'rgba(245,158,11,0.1)' }}>
              <p className="text-xl font-bold" style={{ color: 'var(--va-warning)' }}>{simResult.counts?.REVIEW ?? 0}</p>
              <p className="text-[11px] text-[var(--va-text)]">À vérifier (REVIEW)</p>
            </div>
            <div className="p-3 rounded-lg text-center" style={{ background: 'rgba(239,68,68,0.1)' }}>
              <p className="text-xl font-bold" style={{ color: 'var(--va-danger)' }}>{simResult.counts?.REJECT ?? 0}</p>
              <p className="text-[11px] text-[var(--va-text)]">Rejetés (REJECT)</p>
            </div>
          </div>

          {Array.isArray(simResult.noise_by_source) && simResult.noise_by_source.length > 0 && (
            <div>
              <p className="text-xs font-semibold text-[var(--va-text)] mb-2">Sources générant du bruit</p>
              <div className="space-y-1.5">
                {simResult.noise_by_source.map((src: any) => (
                  <div key={src.source_name} className="flex items-center justify-between text-xs px-3 py-2 rounded-lg" style={{ background: 'var(--va-surface-sunken)', border: '1px solid var(--va-border)' }}>
                    <span className="text-white font-medium">{src.source_name}</span>
                    <span style={{ color: 'var(--va-text-secondary)' }}>
                      {src.keep} KEEP · {src.review} REVIEW · {src.reject} REJECT ({Math.round(src.noise_ratio * 100)}% bruit)
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-2 max-h-80 overflow-y-auto">
            {(simResult.items || []).slice(0, 40).map((it: any) => {
              const st = DECISION_STYLE[it.trace?.decision] ?? DECISION_STYLE.KEEP;
              return (
                <div key={it.id} className="p-3 rounded-lg text-xs border" style={{ background: 'var(--va-surface-sunken)', borderColor: 'var(--va-border)' }}>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="font-semibold text-white truncate">{it.title || 'Sans titre'}</span>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0" style={{ color: st.color, background: st.bg }}>
                      {st.label}
                    </span>
                  </div>
                  <p style={{ color: 'var(--va-text-secondary)' }}>
                    {it.source_name} {it.trace?.matchedTerms?.length ? `· Termes : ${it.trace.matchedTerms.join(', ')}` : ''}
                  </p>
                  <p className="mt-1" style={{ color: 'var(--va-text)' }}>{(it.trace?.reasons || []).join(' · ')}</p>
                  {/* Explications détaillées de la décision (trace renvoyée par le moteur) */}
                  {it.trace?.matchedGroups?.length > 0 && (
                    <p className="mt-1" style={{ color: 'var(--va-text-secondary)' }}>
                      Groupes déclenchés : {it.trace.matchedGroups.join(', ')}
                      {it.trace?.matchedFields?.length ? ` · Champs : ${it.trace.matchedFields.join(', ')}` : ''}
                    </p>
                  )}
                  {it.trace?.priorityTerms?.length > 0 && (
                    <p className="mt-0.5" style={{ color: 'var(--va-text-secondary)' }}>
                      Termes prioritaires : {it.trace.priorityTerms.join(', ')}
                    </p>
                  )}
                  {it.trace?.contextTerms?.length > 0 && (
                    <p className="mt-0.5" style={{ color: 'var(--va-text-secondary)' }}>
                      Contexte : {it.trace.contextTerms.join(', ')}
                    </p>
                  )}
                  {it.trace?.excludedTerms?.length > 0 && (
                    <p className="mt-0.5" style={{ color: 'var(--va-danger)' }}>
                      Exclusions :{' '}
                      {it.trace.excludedTerms
                        .map((ex: any) => `${ex.term} (${ex.severity}${ex.field ? `, ${ex.field}` : ''})`)
                        .join(' · ')}
                    </p>
                  )}
                  {it.trace?.suppressedExclusions?.length > 0 && (
                    <p className="mt-0.5" style={{ color: 'var(--va-success)' }}>
                      Exclusions neutralisées :{' '}
                      {it.trace.suppressedExclusions
                        .map((ex: any) => `${ex.term} (par ${(ex.suppressedBy || []).join(', ')})`)
                        .join(' · ')}
                    </p>
                  )}
                  {it.trace?.rulesTriggered?.length > 0 && (
                    <p className="mt-0.5" style={{ color: 'var(--va-text-muted)' }}>
                      Règles déclenchées : {it.trace.rulesTriggered.join(', ')}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Historique du filtrage */}
      {historyError && (
        <p className="text-xs px-3 py-2 rounded-lg" style={{ background: 'rgba(239,68,68,0.1)', color: 'var(--va-danger)' }} role="alert">
          {formatApiError(historyError, 'Impossible de charger l’historique de filtrage.')}
        </p>
      )}

      {/* Comparaison avant / après */}
      {compareResult && (
        <div style={cardStyle} className="p-5 space-y-4">
          <h3 className="text-sm font-bold text-white">Comparaison avant / après</h3>
          <p className="text-xs" style={{ color: 'var(--va-text-secondary)' }}>
            Avant : règles enregistrées{compareResult.before_rules_version ? ` (v${compareResult.before_rules_version})` : ''}
            {' '}· Après : brouillon courant{compareResult.after_rules_version ? ` (v${compareResult.after_rules_version})` : ''}
            {' '}· {compareResult.comparison?.total_evaluated ?? 0} document(s) évalué(s),{' '}
            {compareResult.comparison?.changed_count ?? 0} décision(s) modifiée(s).
          </p>
          <div className="grid grid-cols-3 gap-3 text-center">
            <div className="p-3 rounded-lg" style={{ background: 'rgba(16,185,129,0.1)' }}>
              <p className="text-xl font-bold" style={{ color: 'var(--va-success)' }}>{compareResult.comparison?.newly_kept ?? 0}</p>
              <p className="text-[11px] text-[var(--va-text)]">Nouveaux KEEP</p>
            </div>
            <div className="p-3 rounded-lg" style={{ background: 'rgba(245,158,11,0.1)' }}>
              <p className="text-xl font-bold" style={{ color: 'var(--va-warning)' }}>{compareResult.comparison?.newly_reviewed ?? 0}</p>
              <p className="text-[11px] text-[var(--va-text)]">Nouveaux REVIEW</p>
            </div>
            <div className="p-3 rounded-lg" style={{ background: 'rgba(239,68,68,0.1)' }}>
              <p className="text-xl font-bold" style={{ color: 'var(--va-danger)' }}>{compareResult.comparison?.newly_rejected ?? 0}</p>
              <p className="text-[11px] text-[var(--va-text)]">Nouveaux REJECT</p>
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            <div className="p-3 rounded-lg space-y-1" style={{ background: 'var(--va-surface-sunken)', border: '1px solid var(--va-border)' }}>
              <p className="font-semibold text-[var(--va-text)]">Avant — KEEP {compareResult.comparison?.before_counts?.KEEP ?? 0} · REVIEW {compareResult.comparison?.before_counts?.REVIEW ?? 0} · REJECT {compareResult.comparison?.before_counts?.REJECT ?? 0}</p>
              <p style={{ color: 'var(--va-text-secondary)' }}>Empreinte : {(compareResult.before_rules_hash || '').slice(0, 12)}…</p>
            </div>
            <div className="p-3 rounded-lg space-y-1" style={{ background: 'var(--va-surface-sunken)', border: '1px solid var(--va-border)' }}>
              <p className="font-semibold text-[var(--va-text)]">Après — KEEP {compareResult.comparison?.after_counts?.KEEP ?? 0} · REVIEW {compareResult.comparison?.after_counts?.REVIEW ?? 0} · REJECT {compareResult.comparison?.after_counts?.REJECT ?? 0}</p>
              <p style={{ color: 'var(--va-text-secondary)' }}>Empreinte : {(compareResult.after_rules_hash || '').slice(0, 12)}…</p>
            </div>
          </div>
          {Array.isArray(compareResult.comparison?.changes) && compareResult.comparison.changes.length > 0 && (
            <div className="space-y-2 max-h-80 overflow-y-auto">
              <p className="text-xs font-semibold text-[var(--va-text)]">Documents dont la décision change</p>
              {compareResult.comparison.changes.slice(0, 40).map((ch: any) => {
                const beforeSt = DECISION_STYLE[ch.before_decision] ?? DECISION_STYLE.KEEP;
                const afterSt = DECISION_STYLE[ch.after_decision] ?? DECISION_STYLE.KEEP;
                return (
                  <div key={ch.id} className="p-3 rounded-lg text-xs border" style={{ background: 'var(--va-surface-sunken)', borderColor: 'var(--va-border)' }}>
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                      <span className="font-semibold text-white truncate">{ch.title || 'Sans titre'}</span>
                      <span className="flex items-center gap-1.5 shrink-0">
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full" style={{ color: beforeSt.color, background: beforeSt.bg }}>{beforeSt.label}</span>
                        <span style={{ color: 'var(--va-text-muted)' }}>→</span>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full" style={{ color: afterSt.color, background: afterSt.bg }}>{afterSt.label}</span>
                      </span>
                    </div>
                    <p style={{ color: 'var(--va-text-secondary)' }}>{ch.source_name || 'Source inconnue'}</p>
                    {ch.before_reasons?.length > 0 && (
                      <p className="mt-1" style={{ color: 'var(--va-text-secondary)' }}>Avant : {ch.before_reasons.join(' · ')}</p>
                    )}
                    {ch.after_reasons?.length > 0 && (
                      <p className="mt-0.5" style={{ color: 'var(--va-text)' }}>Après : {ch.after_reasons.join(' · ')}</p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Versions des règles */}
      {versionsError && (
        <p className="text-xs px-3 py-2 rounded-lg flex items-center justify-between gap-2" style={{ background: 'rgba(239,68,68,0.1)', color: 'var(--va-danger)' }} role="alert">
          <span>{formatApiError(versionsError, 'Impossible de charger les versions des règles.')}</span>
          <button type="button" onClick={() => refetchVersions()} className="underline shrink-0">Réessayer</button>
        </p>
      )}
      {Array.isArray(versionsData) && versionsData.length > 0 && (
        <div style={cardStyle} className="p-5 space-y-2">
          <h3 className="text-sm font-bold text-white mb-2">Versions des règles enregistrées</h3>
          <div className="space-y-1.5 max-h-56 overflow-y-auto">
            {versionsData.map((v: any) => (
              <div key={v.version} className="flex flex-wrap items-center justify-between gap-2 text-xs px-3 py-2 rounded-lg" style={{ background: 'var(--va-surface-sunken)', border: '1px solid var(--va-border)' }}>
                <span className="text-[var(--va-text)]">
                  v{v.version} · {v.saved_at ? new Date(v.saved_at).toLocaleString('fr-FR') : '—'}
                  {v.saved_by ? ` · par ${v.saved_by}` : ''}
                </span>
                <span style={{ color: 'var(--va-text-secondary)' }}>empreinte {(v.rules_hash || '').slice(0, 12)}…</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {Array.isArray(historyData) && historyData.length > 0 && (
        <div style={cardStyle} className="p-5 space-y-2">
          <h3 className="text-sm font-bold text-white mb-2">Historique des exécutions de filtrage</h3>
          <div className="space-y-1.5 max-h-56 overflow-y-auto">
            {historyData.map((h: any) => (
              <div key={h.job_id} className="flex flex-wrap items-center justify-between gap-2 text-xs px-3 py-2 rounded-lg" style={{ background: 'var(--va-surface-sunken)', border: '1px solid var(--va-border)' }}>
                <span className="text-[var(--va-text)]">{h.status} · {h.trigger_type} · {h.started_at ? new Date(h.started_at).toLocaleString('fr-FR') : '—'}</span>
                <span style={{ color: 'var(--va-text-secondary)' }}>
                  {h.collected} collectés · {h.duplicates} doublons · {h.failed} erreurs
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
