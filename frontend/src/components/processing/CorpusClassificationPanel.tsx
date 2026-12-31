/**
 * Panneau « Corpus qualifié, Classification stratégique & Déduplication »
 * Intégré à `ProjectProcessedItemsPage` sans modifier CRAAP ni QCV.
 */
import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { classificationService, formatApiError } from '../../services/api';

const NATURE_META: Record<string, { label: string; color: string; bg: string }> = {
  OPPORTUNITY: { label: 'Opportunité', color: 'var(--va-success)', bg: 'rgba(16,185,129,0.12)' },
  THREAT: { label: 'Menace', color: 'var(--va-danger)', bg: 'rgba(239,68,68,0.12)' },
  RISK: { label: 'Risque', color: 'var(--va-warning)', bg: 'rgba(245,158,11,0.12)' },
  ADVANTAGE: { label: 'Avantage', color: 'var(--va-text-secondary)', bg: 'rgba(165,119,255,0.12)' },
  NEUTRAL: { label: 'Neutre', color: 'var(--va-text-secondary)', bg: 'rgba(148,163,184,0.12)' },
  TO_REVIEW: { label: 'À arbitrer', color: '#f59e0b', bg: 'rgba(245,158,11,0.15)' },
};

const DIM_LABELS: Record<string, string> = {
  thematic: 'Thématique',
  strategic: 'Stratégique',
  axis: 'Par axe',
  hypothesis: 'Par hypothèse',
  temporal: 'Temporelle',
  geographic: 'Géographique',
  actor: 'Par acteur',
};

const cardStyle: React.CSSProperties = {
  background: 'var(--va-surface)',
  border: '1px solid var(--va-border)',
  borderRadius: '1rem',
};

export default function CorpusClassificationPanel({
  projectId,
  mode,
}: {
  projectId: string;
  mode: 'corpus' | 'dedup';
}) {
  const queryClient = useQueryClient();
  const [decision, setDecision] = useState('');
  const [nature, setNature] = useState('');
  const [clsStatus, setClsStatus] = useState('');
  const [search, setSearch] = useState('');
  const [language, setLanguage] = useState('');
  const [axisId, setAxisId] = useState('');
  const [hypothesisId, setHypothesisId] = useState('');
  const [questionId, setQuestionId] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [page, setPage] = useState(1);
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [draftObjectiveIds, setDraftObjectiveIds] = useState<string[]>([]);
  const [draftAxisIds, setDraftAxisIds] = useState<string[]>([]);
  const [draftHypothesisIds, setDraftHypothesisIds] = useState<string[]>([]);
  const [draftQuestionIds, setDraftQuestionIds] = useState<string[]>([]);
  const [draftStatus, setDraftStatus] = useState('TO_REVIEW');
  const [draftNature, setDraftNature] = useState('NEUTRAL');

  const { data: optionsData } = useQuery({
    queryKey: ['classification-options', projectId],
    queryFn: () => classificationService.getOptions(projectId).then((r) => r.data),
    enabled: !!projectId && mode === 'corpus',
  });

  const { data: corpusData, isLoading: corpusLoading, error: corpusError } = useQuery({
    queryKey: ['qualified-corpus', projectId, decision, nature, clsStatus, search, language, axisId, hypothesisId, questionId, dateFrom, dateTo, page],
    queryFn: () =>
      classificationService
        .getQualifiedCorpus(projectId, {
          ...(decision ? { decision } : {}),
          ...(nature ? { nature } : {}),
          ...(clsStatus ? { classification_status: clsStatus } : {}),
          ...(search ? { search } : {}),
          ...(language ? { language } : {}),
          ...(axisId ? { axis_id: axisId } : {}),
          ...(hypothesisId ? { hypothesis_id: hypothesisId } : {}),
          ...(questionId ? { question_id: questionId } : {}),
          ...(dateFrom ? { date_from: `${dateFrom}T00:00:00.000Z` } : {}),
          ...(dateTo ? { date_to: `${dateTo}T23:59:59.999Z` } : {}),
          page,
          limit: 30,
        })
        .then((r) => r.data),
    enabled: !!projectId && mode === 'corpus',
  });

  const { data: dedupData, isLoading: dedupLoading } = useQuery({
    queryKey: ['deduplication-report', projectId],
    queryFn: () => classificationService.getDeduplicationReport(projectId).then((r) => r.data),
    enabled: !!projectId && mode === 'dedup',
  });

  const { data: detailData, isLoading: detailLoading, error: detailError } = useQuery({
    queryKey: ['item-classification', projectId, selectedItemId],
    queryFn: () => classificationService.getItemClassification(projectId, selectedItemId!).then((r) => r.data),
    enabled: !!projectId && !!selectedItemId && mode === 'corpus',
  });

  useEffect(() => {
    const cls = detailData?.classification;
    if (!cls) return;
    setDraftObjectiveIds(cls.objective_ids || []);
    setDraftAxisIds(cls.axis_ids || []);
    setDraftHypothesisIds(cls.hypothesis_ids || []);
    setDraftQuestionIds(cls.question_ids || []);
    setDraftStatus(cls.status || 'TO_REVIEW');
    setDraftNature(cls.strategic_nature || 'NEUTRAL');
  }, [detailData]);

  const classifyMut = useMutation({
    mutationFn: () => classificationService.classifyProject(projectId),
    onSuccess: (res) => {
      const d = res.data ?? {};
      setNotice({
        type: 'ok',
        text: `Classification terminée : ${d.classified ?? 0} classé(s), ${d.skipped_validated ?? 0} validé(s) conservé(s).`,
      });
      queryClient.invalidateQueries({ queryKey: ['qualified-corpus', projectId] });
      queryClient.invalidateQueries({ queryKey: ['deduplication-report', projectId] });
    },
    onError: (err) => setNotice({ type: 'err', text: formatApiError(err, 'Erreur lors de la classification.') }),
  });

  const validateMut = useMutation({
    mutationFn: (payload: { itemId: string; body: Record<string, any> }) =>
      classificationService.updateItemClassification(projectId, payload.itemId, payload.body),
    onSuccess: () => {
      setNotice({ type: 'ok', text: 'Classification validée par l’analyste.' });
      queryClient.invalidateQueries({ queryKey: ['qualified-corpus', projectId] });
      queryClient.invalidateQueries({ queryKey: ['item-classification', projectId, selectedItemId] });
    },
    onError: (err) => setNotice({ type: 'err', text: formatApiError(err, 'Erreur lors de la validation.') }),
  });

  if (mode === 'dedup') {
    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-white">Rapport de déduplication (occurrences conservées)</h2>
            <p className="text-xs mt-0.5" style={{ color: 'var(--va-text-secondary)' }}>
              Détecte SHA-256, URL canonique, contenu normalisé, syndication/republication et quasi-doublons sans supprimer aucune source.
            </p>
          </div>
        </div>

        {dedupLoading ? (
          <p className="text-xs py-10 text-center" style={{ color: 'var(--va-text-secondary)' }}>Analyse des occurrences…</p>
        ) : dedupData ? (
          <>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {[
                { label: 'Occurrences totales', value: dedupData.total_occurrences ?? 0, color: 'var(--va-text)' },
                { label: 'Documents uniques', value: dedupData.unique_documents ?? 0, color: 'var(--va-success)' },
                { label: 'Sources indépendantes', value: dedupData.independent_sources_count ?? 0, color: 'var(--va-text-secondary)' },
                { label: 'Doublons / syndications', value: (dedupData.duplicates || []).length, color: 'var(--va-warning)' },
              ].map((s) => (
                <div key={s.label} style={cardStyle} className="p-4">
                  <p className="text-[10px] font-bold uppercase tracking-wider" style={{ color: 'var(--va-text-secondary)' }}>{s.label}</p>
                  <p className="text-2xl font-bold mt-1" style={{ color: s.color }}>{s.value}</p>
                </div>
              ))}
            </div>

            <div style={cardStyle} className="p-5 space-y-2">
              <p className="text-xs font-bold uppercase tracking-wider mb-2" style={{ color: 'var(--va-text-secondary)' }}>
                Répartition par relation
              </p>
              <div className="flex flex-wrap gap-2 text-xs">
                {Object.entries(dedupData.counts || {}).map(([k, v]) => (
                  <span key={k} className="px-3 py-1 rounded-full" style={{ background: 'var(--va-surface-sunken)', border: '1px solid var(--va-border)', color: 'var(--va-text)' }}>
                    {k} : <strong className="text-[var(--va-text-secondary)]">{String(v)}</strong>
                  </span>
                ))}
              </div>
            </div>

            {(dedupData.duplicates || []).length > 0 && (
              <div style={cardStyle} className="p-5 space-y-2">
                <p className="text-xs font-bold uppercase tracking-wider mb-2" style={{ color: 'var(--va-text-secondary)' }}>
                  Occurrences rapprochées (toutes conservées)
                </p>
                <div className="space-y-2 max-h-96 overflow-y-auto">
                  {dedupData.duplicates.map((dup: any) => (
                    <div key={dup.id} className="p-3 rounded-lg border text-xs" style={{ background: 'var(--va-surface-sunken)', borderColor: 'var(--va-border)' }}>
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                        <span className="font-semibold text-white">{dup.doc_code} · {dup.title || 'Sans titre'}</span>
                        <span className="text-[10px] px-2 py-0.5 rounded-full" style={{ background: 'rgba(245,158,11,0.14)', color: 'var(--va-warning)' }}>
                          {dup.relation?.kind} · {Math.round((dup.relation?.score ?? 0) * 100)}%
                        </span>
                      </div>
                      <p style={{ color: 'var(--va-text-secondary)' }}>
                        Source : {dup.source_name || 'Inconnue'} · Indépendante : {dup.relation?.independent_source ? 'Oui' : 'Non'}
                      </p>
                      <p className="mt-1" style={{ color: 'var(--va-text)' }}>{dup.relation?.reason}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        ) : null}
      </div>
    );
  }

  const rows = corpusData?.data || [];
  const options = optionsData || detailData?.context_options || {};
  const multiSelectValues = (event: React.ChangeEvent<HTMLSelectElement>) =>
    Array.from(event.currentTarget.selectedOptions, (option) => option.value);
  const resetPage = (setter: (value: string) => void) => (value: string) => {
    setter(value);
    setPage(1);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-bold text-white">Corpus documentaire qualifié & Classification stratégique</h2>
          <p className="text-xs mt-0.5" style={{ color: 'var(--va-text-secondary)' }}>
            Identifiants stables DOC/OCC, rattachements multi-axes/hypothèses et 7 dimensions séparées (CRAAP & QCV inchangés).
          </p>
        </div>
        <button
          type="button"
          disabled={classifyMut.isPending}
          onClick={() => classifyMut.mutate()}
          className="text-xs font-semibold px-4 py-2 rounded-lg cursor-pointer disabled:opacity-50"
          style={{ background: '#A577FF', color: 'white' }}
        >
          {classifyMut.isPending ? 'Classification…' : 'Classifier le corpus'}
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

      {/* Filtres */}
      <div className="flex flex-wrap gap-2">
        <input
          value={search}
          onChange={(e) => resetPage(setSearch)(e.target.value)}
          placeholder="Rechercher dans le corpus…"
          className="text-xs px-3 py-2 rounded-lg border outline-none min-w-[200px]"
          style={{ background: 'var(--va-surface-sunken)', borderColor: 'var(--va-border)', color: 'var(--va-text)' }}
        />
        <select value={decision} onChange={(e) => resetPage(setDecision)(e.target.value)}
          className="text-xs px-3 py-2 rounded-lg border outline-none"
          style={{ background: 'var(--va-surface-sunken)', borderColor: 'var(--va-border)', color: 'var(--va-text)' }}>
          <option value="">Toutes qualifications</option>
          <option value="KEEP">KEEP</option>
          <option value="REVIEW">REVIEW</option>
          <option value="EXCLUDE">EXCLUDE</option>
        </select>
        <select value={nature} onChange={(e) => resetPage(setNature)(e.target.value)}
          className="text-xs px-3 py-2 rounded-lg border outline-none"
          style={{ background: 'var(--va-surface-sunken)', borderColor: 'var(--va-border)', color: 'var(--va-text)' }}>
          <option value="">Toutes natures</option>
          <option value="OPPORTUNITY">Opportunité</option>
          <option value="THREAT">Menace</option>
          <option value="RISK">Risque</option>
          <option value="ADVANTAGE">Avantage</option>
          <option value="NEUTRAL">Neutre</option>
          <option value="TO_REVIEW">À arbitrer</option>
        </select>
        <select value={clsStatus} onChange={(e) => resetPage(setClsStatus)(e.target.value)}
          className="text-xs px-3 py-2 rounded-lg border outline-none"
          style={{ background: 'var(--va-surface-sunken)', borderColor: 'var(--va-border)', color: 'var(--va-text)' }}>
          <option value="">Tous statuts</option>
          <option value="ASSIGNED">ASSIGNED</option>
          <option value="TO_REVIEW">TO_REVIEW</option>
          <option value="UNASSIGNED">UNASSIGNED</option>
        </select>
        <select value={language} onChange={(e) => resetPage(setLanguage)(e.target.value)}
          className="text-xs px-3 py-2 rounded-lg border outline-none"
          style={{ background: 'var(--va-surface-sunken)', borderColor: 'var(--va-border)', color: 'var(--va-text)' }}>
          <option value="">Toutes les langues</option>
          <option value="fr">Français</option>
          <option value="en">Anglais</option>
          <option value="ar">Arabe</option>
        </select>
        <select value={axisId} onChange={(e) => resetPage(setAxisId)(e.target.value)}
          className="text-xs px-3 py-2 rounded-lg border outline-none"
          style={{ background: 'var(--va-surface-sunken)', borderColor: 'var(--va-border)', color: 'var(--va-text)' }}>
          <option value="">Tous les axes</option>
          {(options.axes || []).map((axis: any) => <option key={axis.id} value={axis.id}>{axis.code} · {axis.name}</option>)}
        </select>
        <select value={hypothesisId} onChange={(e) => resetPage(setHypothesisId)(e.target.value)}
          className="text-xs px-3 py-2 rounded-lg border outline-none"
          style={{ background: 'var(--va-surface-sunken)', borderColor: 'var(--va-border)', color: 'var(--va-text)' }}>
          <option value="">Toutes les hypothèses</option>
          {(options.hypotheses || []).map((hypothesis: any) => <option key={hypothesis.id} value={hypothesis.id}>{hypothesis.code} · {hypothesis.content}</option>)}
        </select>
        <select value={questionId} onChange={(e) => resetPage(setQuestionId)(e.target.value)}
          className="text-xs px-3 py-2 rounded-lg border outline-none"
          style={{ background: 'var(--va-surface-sunken)', borderColor: 'var(--va-border)', color: 'var(--va-text)' }}>
          <option value="">Toutes les questions</option>
          {(options.questions || []).map((question: any) => <option key={question.id} value={question.id}>{question.code} · {question.question}</option>)}
        </select>
        <label className="text-[11px] text-[var(--va-text-muted)]">
          Publié depuis
          <input type="date" value={dateFrom} onChange={(e) => resetPage(setDateFrom)(e.target.value)}
            className="block text-xs px-2 py-1.5 rounded-lg border"
            style={{ background: 'var(--va-surface-sunken)', borderColor: 'var(--va-border)', color: 'var(--va-text)' }} />
        </label>
        <label className="text-[11px] text-[var(--va-text-muted)]">
          Publié jusqu’au
          <input type="date" value={dateTo} onChange={(e) => resetPage(setDateTo)(e.target.value)}
            className="block text-xs px-2 py-1.5 rounded-lg border"
            style={{ background: 'var(--va-surface-sunken)', borderColor: 'var(--va-border)', color: 'var(--va-text)' }} />
        </label>
      </div>

      {corpusError && (
        <p className="text-xs px-3 py-2 rounded-lg" role="alert"
          style={{ background: 'rgba(239,68,68,0.1)', color: 'var(--va-danger)' }}>
          {formatApiError(corpusError, 'Impossible de charger le corpus.')}
        </p>
      )}

      {corpusLoading ? (
        <p className="text-xs py-10 text-center" style={{ color: 'var(--va-text-secondary)' }}>Chargement du corpus…</p>
      ) : (
        <>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="space-y-2 max-h-[540px] overflow-y-auto">
            {rows.length === 0 ? (
              <p className="text-xs py-8 text-center rounded-xl border" style={{ ...cardStyle, color: 'var(--va-text-secondary)' }}>
                Aucun document correspondant aux filtres.
              </p>
            ) : (
              rows.map((row: any) => {
                const nat = NATURE_META[row.strategic_nature] ?? NATURE_META.NEUTRAL;
                return (
                  <button
                    key={row.id}
                    type="button"
                    onClick={() => setSelectedItemId(row.id)}
                    className="w-full text-left p-3.5 rounded-xl border cursor-pointer transition"
                    style={{
                      background: 'var(--va-surface)',
                      borderColor: selectedItemId === row.id ? '#A577FF' : 'var(--va-border)',
                    }}
                  >
                    <div className="flex flex-wrap items-center gap-1.5 mb-1">
                      <span className="text-[10px] font-mono text-[var(--va-text-muted)]">{row.doc_code}</span>
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full" style={{ color: nat.color, background: nat.bg }}>
                        {nat.label}
                      </span>
                      <span className="text-[10px] px-2 py-0.5 rounded-full" style={{ background: 'var(--va-surface-sunken)', color: 'var(--va-text)' }}>
                        {row.qualification_decision || 'NON QUAL.'}
                      </span>
                      {row.validated && (
                        <span className="text-[10px] px-2 py-0.5 rounded-full" style={{ background: 'rgba(16,185,129,0.14)', color: 'var(--va-success)' }}>
                          Validé
                        </span>
                      )}
                    </div>
                    <p className="text-sm font-semibold text-white line-clamp-2">{row.title || 'Sans titre'}</p>
                    <p className="text-[11px] mt-1" style={{ color: 'var(--va-text-secondary)' }}>
                      {row.source_name || 'Source'} · {row.classification_status} · {row.axis_count} axe(s) · {row.hypothesis_count} hyp. · {row.figures_count} chiffre(s)
                    </p>
                  </button>
                );
              })
            )}
          </div>

          {/* Fiche détail & validation analyste */}
          <div>
            {detailLoading ? (
              <div style={cardStyle} className="p-8 text-center text-xs text-[var(--va-text-muted)]" role="status">
                Chargement du document et de sa classification…
              </div>
            ) : detailError ? (
              <div style={cardStyle} className="p-8 text-center text-xs text-red-300" role="alert">
                {formatApiError(detailError, 'Impossible de charger le détail du document.')}
              </div>
            ) : !selectedItemId || !detailData ? (
              <div style={cardStyle} className="p-8 text-center text-xs text-[var(--va-text-muted)]">
                Sélectionnez un document pour inspecter les 7 dimensions de pertinence, la pré-extraction structurée et valider sa classification stratégique.
              </div>
            ) : (
              <div style={cardStyle} className="p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-mono text-[var(--va-text-secondary)]">
                    {detailData.doc_code} · {detailData.occ_code}
                  </span>
                  <span className="text-[11px]" style={{ color: 'var(--va-text-secondary)' }}>
                    Origine : {detailData.classification?.origin} · {detailData.classification?.validated ? 'Validé' : 'Proposition'}
                  </span>
                </div>
                <div>
                  <h3 className="text-sm font-bold text-white">{detailData.document?.title || 'Sans titre'}</h3>
                  <p className="text-[11px] mt-1" style={{ color: 'var(--va-text-secondary)' }}>
                    {detailData.document?.source_name || 'Source inconnue'} · {detailData.document?.language || 'Langue inconnue'} ·
                    {' '}{detailData.document?.published_at ? new Date(detailData.document.published_at).toLocaleDateString() : 'Date inconnue'}
                    {detailData.document?.article_url && (
                      <> · <a href={detailData.document.article_url} target="_blank" rel="noreferrer" className="text-[var(--va-text-secondary)] underline">Ouvrir la source</a></>
                    )}
                  </p>
                  {detailData.document?.qualification && (
                    <p className="text-[11px] mt-1" style={{ color: 'var(--va-text)' }}>
                      Qualification : <strong>{detailData.document.qualification.decision}</strong>
                      {detailData.document.qualification.reasons && (
                        <> · {typeof detailData.document.qualification.reasons === 'string'
                          ? detailData.document.qualification.reasons
                          : JSON.stringify(detailData.document.qualification.reasons)}</>
                      )}
                    </p>
                  )}
                  {detailData.classification?.rationale && (
                    <p className="text-[11px] mt-1" style={{ color: 'var(--va-text)' }}>
                      Justification : {detailData.classification.rationale}
                    </p>
                  )}
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {[
                    { label: 'Contenu brut', text: detailData.document?.content_raw },
                    { label: 'Contenu nettoyé', text: detailData.document?.content_clean },
                  ].map((content) => (
                    <section key={content.label} className="p-3 rounded-lg border" style={{ background: 'var(--va-surface-sunken)', borderColor: 'var(--va-border)' }}>
                      <h4 className="text-[10px] font-bold uppercase tracking-wider mb-2" style={{ color: 'var(--va-text-secondary)' }}>{content.label}</h4>
                      <p className="text-xs whitespace-pre-wrap max-h-48 overflow-y-auto" style={{ color: 'var(--va-text)' }}>
                        {content.text || 'Contenu non disponible.'}
                      </p>
                    </section>
                  ))}
                </div>

                {/* 7 dimensions séparées */}
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-wider mb-2" style={{ color: 'var(--va-text-secondary)' }}>
                    Évaluation sur 7 dimensions (sans fusion)
                  </p>
                  <div className="space-y-1.5">
                    {Object.entries(detailData.classification?.dimensions || {}).map(([key, val]: [string, any]) => (
                      <div key={key} className="flex items-start justify-between gap-2 text-xs px-3 py-1.5 rounded-lg" style={{ background: 'var(--va-surface-sunken)' }}>
                        <span className="font-semibold text-[var(--va-text)]">{DIM_LABELS[key] ?? key}</span>
                        <span className="text-right" style={{ color: val.status === 'RELEVANT' ? 'var(--va-success)' : val.status === 'PARTIAL' ? 'var(--va-warning)' : 'var(--va-text-secondary)' }}>
                          {val.status}{val.score != null ? ` (${Math.round(val.score * 100)}%)` : ''} — {val.rationale}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Pré-extraction structurée */}
                {detailData.prepared_signals && (
                  <div className="text-xs space-y-1.5 p-3 rounded-lg" style={{ background: 'var(--va-surface-sunken)', border: '1px solid var(--va-border)' }}>
                    <p className="font-semibold text-[var(--va-text)]">Signaux factuels pré-extraits</p>
                    <p style={{ color: 'var(--va-text-secondary)' }}>
                      Chiffres : {(detailData.prepared_signals.figures || []).length} · Dates UTC : {(detailData.prepared_signals.dates || []).length} · Acronymes : {(detailData.prepared_signals.acronyms || []).slice(0, 8).join(', ') || '—'}
                    </p>
                  </div>
                )}

                <section className="space-y-3 border-t pt-3" style={{ borderColor: 'var(--va-border)' }}>
                  <h4 className="text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--va-text-secondary)' }}>
                    Corriger les rattachements proposés
                  </h4>
                  {[
                    { label: 'Objectifs', values: options.objectives || [], selected: draftObjectiveIds, change: setDraftObjectiveIds, text: (item: any) => `${item.code} · ${item.content}` },
                    { label: 'Axes', values: options.axes || [], selected: draftAxisIds, change: setDraftAxisIds, text: (item: any) => `${item.code} · ${item.name}` },
                    { label: 'Hypothèses', values: options.hypotheses || [], selected: draftHypothesisIds, change: setDraftHypothesisIds, text: (item: any) => `${item.code} · ${item.content}` },
                    { label: 'Questions', values: options.questions || [], selected: draftQuestionIds, change: setDraftQuestionIds, text: (item: any) => `${item.code} · ${item.question}` },
                  ].map((field) => (
                    <label key={field.label} className="block text-[11px] text-[var(--va-text)]">
                      {field.label} (sélection multiple)
                      <select multiple value={field.selected}
                        onChange={(event) => field.change(multiSelectValues(event))}
                        className="block w-full mt-1 min-h-20 px-2 py-1 rounded-lg border"
                        style={{ background: 'var(--va-surface-sunken)', borderColor: 'var(--va-border)', color: 'var(--va-text)' }}>
                        {field.values.map((item: any) => <option key={item.id} value={item.id}>{field.text(item)}</option>)}
                      </select>
                    </label>
                  ))}
                  <div className="flex flex-wrap gap-3">
                    <label className="text-[11px] text-[var(--va-text)]">
                      Statut
                      <select value={draftStatus} onChange={(event) => setDraftStatus(event.target.value)}
                        className="block mt-1 px-2 py-1.5 rounded-lg border"
                        style={{ background: 'var(--va-surface-sunken)', borderColor: 'var(--va-border)', color: 'var(--va-text)' }}>
                        <option value="ASSIGNED">ASSIGNED</option>
                        <option value="TO_REVIEW">TO_REVIEW</option>
                        <option value="UNASSIGNED">UNASSIGNED</option>
                      </select>
                    </label>
                    <label className="text-[11px] text-[var(--va-text)]">
                      Nature stratégique
                      <select value={draftNature} onChange={(event) => setDraftNature(event.target.value)}
                        className="block mt-1 px-2 py-1.5 rounded-lg border"
                        style={{ background: 'var(--va-surface-sunken)', borderColor: 'var(--va-border)', color: 'var(--va-text)' }}>
                        {(['OPPORTUNITY', 'THREAT', 'RISK', 'ADVANTAGE', 'NEUTRAL'] as const).map((value) => (
                          <option key={value} value={value}>{NATURE_META[value].label}</option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <button type="button" disabled={validateMut.isPending}
                    onClick={() => validateMut.mutate({
                      itemId: selectedItemId,
                      body: {
                        objective_ids: draftObjectiveIds,
                        axis_ids: draftAxisIds,
                        hypothesis_ids: draftHypothesisIds,
                        question_ids: draftQuestionIds,
                        strategic_nature: draftNature,
                        status: draftStatus,
                        validated: true,
                      },
                    })}
                    className="text-xs font-semibold px-3 py-2 rounded-lg disabled:opacity-50"
                    style={{ background: '#A577FF', color: 'white' }}>
                    {validateMut.isPending ? 'Enregistrement…' : 'Enregistrer et valider'}
                  </button>
                </section>

                {/* Actions validation rapide analyste */}
                <div className="flex flex-wrap gap-2 pt-2 border-t" style={{ borderColor: 'var(--va-border)' }}>
                  {(['OPPORTUNITY', 'THREAT', 'RISK', 'ADVANTAGE', 'NEUTRAL'] as const).map((n) => (
                    <button
                      key={n}
                      type="button"
                      disabled={validateMut.isPending}
                      onClick={() =>
                        validateMut.mutate({
                          itemId: selectedItemId,
                          body: { strategic_nature: n, status: 'ASSIGNED', validated: true },
                        })
                      }
                      className="text-[11px] font-semibold px-2.5 py-1 rounded-lg border cursor-pointer disabled:opacity-50"
                      style={{
                        background: detailData.classification?.strategic_nature === n ? NATURE_META[n].bg : 'transparent',
                        color: NATURE_META[n].color,
                        borderColor: 'var(--va-border-strong)',
                      }}
                    >
                      Valider {NATURE_META[n].label}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
        <div className="flex items-center justify-between gap-3 text-xs" style={{ color: 'var(--va-text-secondary)' }}>
          <span>
            {corpusData?.total ?? 0} document(s) · page {page} / {Math.max(corpusData?.total_pages ?? 1, 1)}
          </span>
          <div className="flex gap-2">
            <button type="button" disabled={page <= 1}
              onClick={() => setPage((current) => Math.max(1, current - 1))}
              className="px-3 py-1.5 rounded-lg border disabled:opacity-40"
              style={{ borderColor: 'var(--va-border-strong)', color: 'var(--va-text)' }}>
              Précédent
            </button>
            <button type="button" disabled={page >= (corpusData?.total_pages ?? 1)}
              onClick={() => setPage((current) => current + 1)}
              className="px-3 py-1.5 rounded-lg border disabled:opacity-40"
              style={{ borderColor: 'var(--va-border-strong)', color: 'var(--va-text)' }}>
              Suivant
            </button>
          </div>
        </div>
        </>
      )}
    </div>
  );
}
