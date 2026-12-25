/**
 * Panneau « Corpus qualifié, Classification stratégique & Déduplication »
 * Intégré à `ProjectProcessedItemsPage` sans modifier CRAAP ni QCV.
 */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { classificationService, formatApiError } from '../../services/api';

const NATURE_META: Record<string, { label: string; color: string; bg: string }> = {
  OPPORTUNITY: { label: 'Opportunité', color: '#34d399', bg: 'rgba(16,185,129,0.12)' },
  THREAT: { label: 'Menace', color: '#f87171', bg: 'rgba(239,68,68,0.12)' },
  RISK: { label: 'Risque', color: '#fbbf24', bg: 'rgba(245,158,11,0.12)' },
  ADVANTAGE: { label: 'Avantage', color: '#60a5fa', bg: 'rgba(59,130,246,0.12)' },
  NEUTRAL: { label: 'Neutre', color: '#94a3b8', bg: 'rgba(148,163,184,0.12)' },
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
  background: '#161b27',
  border: '1px solid #1e2535',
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
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const { data: corpusData, isLoading: corpusLoading } = useQuery({
    queryKey: ['qualified-corpus', projectId, decision, nature, clsStatus, search],
    queryFn: () =>
      classificationService
        .getQualifiedCorpus(projectId, {
          ...(decision ? { decision } : {}),
          ...(nature ? { nature } : {}),
          ...(clsStatus ? { classification_status: clsStatus } : {}),
          ...(search ? { search } : {}),
          limit: 120,
        })
        .then((r) => r.data),
    enabled: !!projectId && mode === 'corpus',
  });

  const { data: dedupData, isLoading: dedupLoading } = useQuery({
    queryKey: ['deduplication-report', projectId],
    queryFn: () => classificationService.getDeduplicationReport(projectId).then((r) => r.data),
    enabled: !!projectId && mode === 'dedup',
  });

  const { data: detailData } = useQuery({
    queryKey: ['item-classification', projectId, selectedItemId],
    queryFn: () => classificationService.getItemClassification(projectId, selectedItemId!).then((r) => r.data),
    enabled: !!projectId && !!selectedItemId && mode === 'corpus',
  });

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
            <p className="text-xs mt-0.5" style={{ color: '#94a3b8' }}>
              Détecte SHA-256, URL canonique, contenu normalisé, syndication/republication et quasi-doublons sans supprimer aucune source.
            </p>
          </div>
        </div>

        {dedupLoading ? (
          <p className="text-xs py-10 text-center" style={{ color: '#94a3b8' }}>Analyse des occurrences…</p>
        ) : dedupData ? (
          <>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {[
                { label: 'Occurrences totales', value: dedupData.total_occurrences ?? 0, color: '#cbd5e1' },
                { label: 'Documents uniques', value: dedupData.unique_documents ?? 0, color: '#34d399' },
                { label: 'Sources indépendantes', value: dedupData.independent_sources_count ?? 0, color: '#60a5fa' },
                { label: 'Doublons / syndications', value: (dedupData.duplicates || []).length, color: '#fbbf24' },
              ].map((s) => (
                <div key={s.label} style={cardStyle} className="p-4">
                  <p className="text-[10px] font-bold uppercase tracking-wider" style={{ color: '#94a3b8' }}>{s.label}</p>
                  <p className="text-2xl font-bold mt-1" style={{ color: s.color }}>{s.value}</p>
                </div>
              ))}
            </div>

            <div style={cardStyle} className="p-5 space-y-2">
              <p className="text-xs font-bold uppercase tracking-wider mb-2" style={{ color: '#94a3b8' }}>
                Répartition par relation
              </p>
              <div className="flex flex-wrap gap-2 text-xs">
                {Object.entries(dedupData.counts || {}).map(([k, v]) => (
                  <span key={k} className="px-3 py-1 rounded-full" style={{ background: '#0f1117', border: '1px solid #1e2535', color: '#e2e8f0' }}>
                    {k} : <strong className="text-blue-400">{String(v)}</strong>
                  </span>
                ))}
              </div>
            </div>

            {(dedupData.duplicates || []).length > 0 && (
              <div style={cardStyle} className="p-5 space-y-2">
                <p className="text-xs font-bold uppercase tracking-wider mb-2" style={{ color: '#94a3b8' }}>
                  Occurrences rapprochées (toutes conservées)
                </p>
                <div className="space-y-2 max-h-96 overflow-y-auto">
                  {dedupData.duplicates.map((dup: any) => (
                    <div key={dup.id} className="p-3 rounded-lg border text-xs" style={{ background: '#0f1117', borderColor: '#1e2535' }}>
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                        <span className="font-semibold text-white">{dup.doc_code} · {dup.title || 'Sans titre'}</span>
                        <span className="text-[10px] px-2 py-0.5 rounded-full" style={{ background: 'rgba(245,158,11,0.14)', color: '#fbbf24' }}>
                          {dup.relation?.kind} · {Math.round((dup.relation?.score ?? 0) * 100)}%
                        </span>
                      </div>
                      <p style={{ color: '#94a3b8' }}>
                        Source : {dup.source_name || 'Inconnue'} · Indépendante : {dup.relation?.independent_source ? 'Oui' : 'Non'}
                      </p>
                      <p className="mt-1" style={{ color: '#cbd5e1' }}>{dup.relation?.reason}</p>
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

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-bold text-white">Corpus documentaire qualifié & Classification stratégique</h2>
          <p className="text-xs mt-0.5" style={{ color: '#94a3b8' }}>
            Identifiants stables DOC/OCC, rattachements multi-axes/hypothèses et 7 dimensions séparées (CRAAP & QCV inchangés).
          </p>
        </div>
        <button
          type="button"
          disabled={classifyMut.isPending}
          onClick={() => classifyMut.mutate()}
          className="text-xs font-semibold px-4 py-2 rounded-lg cursor-pointer disabled:opacity-50"
          style={{ background: '#2563eb', color: 'white' }}
        >
          {classifyMut.isPending ? 'Classification…' : 'Classifier le corpus'}
        </button>
      </div>

      {notice && (
        <p className="text-xs px-3 py-2 rounded-lg"
          style={{
            background: notice.type === 'err' ? 'rgba(239,68,68,0.1)' : 'rgba(16,185,129,0.1)',
            color: notice.type === 'err' ? '#fca5a5' : '#6ee7b7',
          }}>
          {notice.text}
        </p>
      )}

      {/* Filtres */}
      <div className="flex flex-wrap gap-2">
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Rechercher dans le corpus…"
          className="text-xs px-3 py-2 rounded-lg border outline-none min-w-[200px]"
          style={{ background: '#0f1117', borderColor: '#1e2535', color: '#f1f5f9' }}
        />
        <select value={decision} onChange={(e) => setDecision(e.target.value)}
          className="text-xs px-3 py-2 rounded-lg border outline-none"
          style={{ background: '#0f1117', borderColor: '#1e2535', color: '#f1f5f9' }}>
          <option value="">Toutes qualifications</option>
          <option value="KEEP">KEEP</option>
          <option value="REVIEW">REVIEW</option>
          <option value="EXCLUDE">EXCLUDE</option>
        </select>
        <select value={nature} onChange={(e) => setNature(e.target.value)}
          className="text-xs px-3 py-2 rounded-lg border outline-none"
          style={{ background: '#0f1117', borderColor: '#1e2535', color: '#f1f5f9' }}>
          <option value="">Toutes natures</option>
          <option value="OPPORTUNITY">Opportunité</option>
          <option value="THREAT">Menace</option>
          <option value="RISK">Risque</option>
          <option value="ADVANTAGE">Avantage</option>
          <option value="NEUTRAL">Neutre</option>
          <option value="TO_REVIEW">À arbitrer</option>
        </select>
        <select value={clsStatus} onChange={(e) => setClsStatus(e.target.value)}
          className="text-xs px-3 py-2 rounded-lg border outline-none"
          style={{ background: '#0f1117', borderColor: '#1e2535', color: '#f1f5f9' }}>
          <option value="">Tous statuts</option>
          <option value="ASSIGNED">ASSIGNED</option>
          <option value="TO_REVIEW">TO_REVIEW</option>
          <option value="UNASSIGNED">UNASSIGNED</option>
        </select>
      </div>

      {corpusLoading ? (
        <p className="text-xs py-10 text-center" style={{ color: '#94a3b8' }}>Chargement du corpus…</p>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="space-y-2 max-h-[540px] overflow-y-auto">
            {rows.length === 0 ? (
              <p className="text-xs py-8 text-center rounded-xl border" style={{ ...cardStyle, color: '#94a3b8' }}>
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
                      background: '#161b27',
                      borderColor: selectedItemId === row.id ? '#3b82f6' : '#1e2535',
                    }}
                  >
                    <div className="flex flex-wrap items-center gap-1.5 mb-1">
                      <span className="text-[10px] font-mono text-slate-400">{row.doc_code}</span>
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full" style={{ color: nat.color, background: nat.bg }}>
                        {nat.label}
                      </span>
                      <span className="text-[10px] px-2 py-0.5 rounded-full" style={{ background: '#0f1117', color: '#cbd5e1' }}>
                        {row.qualification_decision || 'NON QUAL.'}
                      </span>
                      {row.validated && (
                        <span className="text-[10px] px-2 py-0.5 rounded-full" style={{ background: 'rgba(16,185,129,0.14)', color: '#34d399' }}>
                          Validé
                        </span>
                      )}
                    </div>
                    <p className="text-sm font-semibold text-white line-clamp-2">{row.title || 'Sans titre'}</p>
                    <p className="text-[11px] mt-1" style={{ color: '#94a3b8' }}>
                      {row.source_name || 'Source'} · {row.classification_status} · {row.axis_count} axe(s) · {row.hypothesis_count} hyp. · {row.figures_count} chiffre(s)
                    </p>
                  </button>
                );
              })
            )}
          </div>

          {/* Fiche détail & validation analyste */}
          <div>
            {!selectedItemId || !detailData ? (
              <div style={cardStyle} className="p-8 text-center text-xs text-slate-400">
                Sélectionnez un document pour inspecter les 7 dimensions de pertinence, la pré-extraction structurée et valider sa classification stratégique.
              </div>
            ) : (
              <div style={cardStyle} className="p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-mono text-blue-400">
                    {detailData.doc_code} · {detailData.occ_code}
                  </span>
                  <span className="text-[11px]" style={{ color: '#94a3b8' }}>
                    Origine : {detailData.classification?.origin} · {detailData.classification?.validated ? 'Validé' : 'Proposition'}
                  </span>
                </div>

                {/* 7 dimensions séparées */}
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-wider mb-2" style={{ color: '#94a3b8' }}>
                    Évaluation sur 7 dimensions (sans fusion)
                  </p>
                  <div className="space-y-1.5">
                    {Object.entries(detailData.classification?.dimensions || {}).map(([key, val]: [string, any]) => (
                      <div key={key} className="flex items-start justify-between gap-2 text-xs px-3 py-1.5 rounded-lg" style={{ background: '#0f1117' }}>
                        <span className="font-semibold text-slate-200">{DIM_LABELS[key] ?? key}</span>
                        <span className="text-right" style={{ color: val.status === 'RELEVANT' ? '#34d399' : val.status === 'PARTIAL' ? '#fbbf24' : '#94a3b8' }}>
                          {val.status}{val.score != null ? ` (${Math.round(val.score * 100)}%)` : ''} — {val.rationale}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Pré-extraction structurée */}
                {detailData.prepared_signals && (
                  <div className="text-xs space-y-1.5 p-3 rounded-lg" style={{ background: '#0f1117', border: '1px solid #1e2535' }}>
                    <p className="font-semibold text-slate-200">Signaux factuels pré-extraits</p>
                    <p style={{ color: '#94a3b8' }}>
                      Chiffres : {(detailData.prepared_signals.figures || []).length} · Dates UTC : {(detailData.prepared_signals.dates || []).length} · Acronymes : {(detailData.prepared_signals.acronyms || []).slice(0, 8).join(', ') || '—'}
                    </p>
                  </div>
                )}

                {/* Actions validation rapide analyste */}
                <div className="flex flex-wrap gap-2 pt-2 border-t" style={{ borderColor: '#1e2535' }}>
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
                        borderColor: '#2d3a52',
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
      )}
    </div>
  );
}
