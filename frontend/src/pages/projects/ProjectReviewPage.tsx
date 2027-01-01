import { useMemo, useState, useRef } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Layout from '../../components/layout/Layout';
import AiSecondOpinion from '../../components/AiSecondOpinion';
import {
  aiEnrichmentService,
  formatApiError,
  qualificationService,
} from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { useOrgRole } from '../../hooks/useOrgRole';

type HumanStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

interface ReviewRow {
  id: string;
  processed_item_id: string;
  decision: 'KEEP' | 'REVIEW' | 'EXCLUDE';
  relevance_score: number;
  reasons: Array<{ code: string; message: string; severity?: string }>;
  evaluated_at: string;
  document: {
    id: string;
    title: string | null;
    source_name: string | null;
    source_type: string | null;
    source_url: string | null;
    article_url: string | null;
    published_at: string | null;
    content_excerpt: string | null;
    raw_item_id: string | null;
    file_name: string | null;
    pages: number | null;
    extraction_status: string | null;
  } | null;
  human_status: HumanStatus;
  human_review: {
    decision: 'APPROVED' | 'REJECTED';
    comment: string | null;
    created_at: string;
    reviewer: { nom: string; email: string } | null;
  } | null;
  enrichment_eligible: boolean;
}

interface ReviewDetail {
  qualification: ReviewRow & { geo_decision: string; trigger: string; config_version: number };
  document: ReviewRow['document'] & {
    content_clean: string | null;
    collection_plan_id: string | null;
  };
  project: {
    id: string;
    nom: string;
    description: string | null;
    problematique: string | null;
    perimeters: Array<{ id: string; name: string | null; type: string; value: string | null }>;
  } | null;
  context: {
    plan_question: string | null;
    hypothesis: { id: string; content: string } | null;
  };
  keywords: {
    required: string[];
    context: string[];
    excluded: string[];
    perimeters: string[];
    competitors: string[];
  };
  enriched_summary: string | null;
  enriched_answer: string | null;
  review: {
    is_current: boolean;
    can_review: boolean;
    status: HumanStatus;
    current: ReviewRow['human_review'];
    history: Array<{
      id: string;
      decision: 'APPROVED' | 'REJECTED';
      comment: string | null;
      created_at: string;
      reviewer: { nom: string; email: string } | null;
    }>;
  };
  enrichment_eligible: boolean;
}

const cardStyle: React.CSSProperties = {
  background: 'var(--va-surface)',
  border: '1px solid var(--va-border)',
  borderRadius: '1rem',
};

const formatDate = (value?: string | null) => {
  if (!value) return '—';
  return new Date(value).toLocaleDateString('fr-FR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

const statusStyle: Record<HumanStatus, { label: string; color: string; bg: string; border: string }> = {
  PENDING: {
    label: 'En attente de décision',
    color: 'var(--va-warning)',
    bg: 'rgba(251,191,36,0.1)',
    border: 'rgba(251,191,36,0.25)',
  },
  APPROVED: {
    label: 'Approuvé par l’analyste',
    color: 'var(--va-success)',
    bg: 'rgba(16,185,129,0.1)',
    border: 'rgba(16,185,129,0.25)',
  },
  REJECTED: {
    label: 'Refusé par l’analyste',
    color: 'var(--va-danger)',
    bg: 'rgba(239,68,68,0.1)',
    border: 'rgba(239,68,68,0.25)',
  },
};

function StatusBadge({ status }: { status: HumanStatus }) {
  const s = statusStyle[status];
  return (
    <span
      className="text-[10px] font-bold px-2 py-0.5 rounded-md whitespace-nowrap"
      style={{ color: s.color, background: s.bg, border: `1px solid ${s.border}` }}
    >
      {s.label}
    </span>
  );
}

function Chips({ label, values }: { label: string; values?: string[] }) {
  if (!values || values.length === 0) return null;
  return (
    <div>
      <p className="text-[10px] font-bold uppercase tracking-widest mb-1.5" style={{ color: 'var(--va-text-muted)' }}>
        {label}
      </p>
      <div className="flex flex-wrap gap-1.5">
        {values.map((value) => (
          <span
            key={value}
            className="text-xs px-2 py-0.5 rounded-md"
            style={{ background: 'var(--va-surface-sunken)', color: 'var(--va-text)', border: '1px solid var(--va-border)' }}
          >
            {value}
          </span>
        ))}
      </div>
    </div>
  );
}

export default function ProjectReviewPage() {
  const { id: projectId } = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { canWrite, role } = useOrgRole();
  const canDecide = (user?.type_utilisateur === 'INDIVIDUEL' && !role) || canWrite;

  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [comment, setComment] = useState('');
  const [notification, setNotification] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);
  const limit = 20;

  const notify = (type: 'success' | 'error', msg: string) => {
    setNotification({ type, msg });
    window.setTimeout(() => setNotification(null), 8000);
  };

  const invalidateAll = () => {
    queryClient.invalidateQueries({ queryKey: ['review-queue', projectId] });
    queryClient.invalidateQueries({ queryKey: ['review-detail', projectId] });
    queryClient.invalidateQueries({ queryKey: ['qualifications', projectId] });
    queryClient.invalidateQueries({ queryKey: ['qualifications-summary', projectId] });
    queryClient.invalidateQueries({ queryKey: ['enriched-items', projectId] });
    queryClient.invalidateQueries({ queryKey: ['ai-stats', projectId] });
  };

  const { data, isLoading, isError, error, refetch } = useQuery<{
    data: ReviewRow[];
    total: number;
    page: number;
    pages: number;
  }>({
    queryKey: ['review-queue', projectId, page, search],
    queryFn: () =>
      qualificationService
        .getReviewQueue(projectId!, { page, limit, search: search || undefined })
        .then((r) => r.data),
    enabled: !!projectId,
  });

  const { data: detail, isLoading: detailLoading, isError: detailError, error: detailErrorObj } =
    useQuery<ReviewDetail>({
      queryKey: ['review-detail', projectId, selectedId],
      queryFn: () =>
        qualificationService.getReviewDetail(projectId!, selectedId!).then((r) => r.data),
      enabled: !!projectId && !!selectedId,
    });

  const { data: jobs } = useQuery<any[]>({
    queryKey: ['enrichment-jobs', projectId],
    queryFn: () => aiEnrichmentService.getJobs(projectId!, 1).then((r) => r.data),
    enabled: !!projectId,
  });
  const runningJob = Array.isArray(jobs) && jobs[0]?.status === 'RUNNING' ? jobs[0] : null;

  const approveMutation = useMutation({
    mutationFn: (qualificationId: string) =>
      qualificationService.approveReview(projectId!, qualificationId, comment.trim() || undefined),
    onSuccess: (res) => {
      invalidateAll();
      setComment('');
      notify(
        'success',
        res.data.created
          ? 'Document approuvé pour l’analyse. La décision automatique reste REVIEW.'
          : 'Ce document était déjà approuvé : aucune nouvelle décision créée.',
      );
    },
    onError: (err) =>
      notify('error', formatApiError(err, 'Impossible d’approuver ce document.')),
  });

  const rejectMutation = useMutation({
    mutationFn: (qualificationId: string) =>
      qualificationService.rejectReview(projectId!, qualificationId, comment.trim()),
    onSuccess: () => {
      invalidateAll();
      setComment('');
      notify('success', 'Document refusé. Il reste bloqué pour l’enrichissement.');
    },
    onError: (err) =>
      notify('error', formatApiError(err, 'Impossible de refuser ce document.')),
  });

  const enrichMutation = useMutation({
    mutationFn: () => aiEnrichmentService.enrichProject(projectId!),
    onSuccess: (res) => {
      invalidateAll();
      const d = res.data;
      notify(
        'success',
        `Enrichissement terminé : ${d.processed ?? 0} traité(s) · ${d.skipped ?? 0} ignoré(s) · ${d.failed ?? 0} erreur(s).`,
      );
    },
    onError: (err) =>
      notify('error', formatApiError(err, 'Impossible de lancer l’enrichissement.')),
  });

  const rows = data?.data ?? [];
  const counters = useMemo(() => {
    const counts = { PENDING: 0, APPROVED: 0, REJECTED: 0 };
    for (const row of rows) counts[row.human_status] += 1;
    return counts;
  }, [rows]);

  // Le motif manquant est signalé à côté du bouton, pas seulement en haut d'écran.
  const [reasonMissing, setReasonMissing] = useState(false);
  const commentRef = useRef<HTMLTextAreaElement>(null);

  const handleDecision = (kind: 'approve' | 'reject') => {
    if (!detail) return;
    if (kind === 'reject' && !comment.trim()) {
      setReasonMissing(true);
      commentRef.current?.focus();
      return;
    }
    const label = kind === 'approve' ? 'approuver' : 'refuser';
    if (!window.confirm(`Confirmer la décision de ${label} ce document ?`)) return;
    if (kind === 'approve') approveMutation.mutate(detail.qualification.id);
    else rejectMutation.mutate(detail.qualification.id);
  };

  const busy = approveMutation.isPending || rejectMutation.isPending;

  return (
    <Layout>
      <div className="p-4 sm:p-8 max-w-6xl mx-auto">
        {notification && (
          <div
            className="mb-4 px-4 py-3 rounded-xl text-sm font-medium"
            style={
              notification.type === 'success'
                ? {
                    background: 'rgba(16,185,129,0.1)',
                    color: 'var(--va-success)',
                    border: '1px solid rgba(16,185,129,0.2)',
                  }
                : {
                    background: 'rgba(239,68,68,0.1)',
                    color: 'var(--va-danger)',
                    border: '1px solid rgba(239,68,68,0.2)',
                  }
            }
          >
            {notification.msg}
          </div>
        )}

        <div className="flex items-center gap-2 mb-6 text-xs" style={{ color: 'var(--va-text-muted)' }}>
          <Link to="/projects" className="hover:text-white transition">Projets</Link>
          <span>/</span>
          <Link to={`/projects/${projectId}`} className="hover:text-white transition">Projet</Link>
          <span>/</span>
          <span style={{ color: 'var(--va-text)' }}>Validation des documents</span>
        </div>

        <div className="flex flex-wrap items-end justify-between gap-4 mb-6">
          <div>
            <h1 className="text-2xl font-bold text-white">Documents à examiner</h1>
            <p className="text-sm mt-1" style={{ color: 'var(--va-text-muted)' }}>
              La qualification automatique (REVIEW) est conservée. Votre décision humaine est
              enregistrée séparément et historisée. Un document approuvé peut ensuite être analysé par l’IA.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link
              to={`/projects/${projectId}/qualifications`}
              className="text-xs font-semibold px-3 py-2.5 rounded-xl"
              style={{ background: 'var(--va-surface)', color: 'var(--va-text-secondary)', border: '1px solid var(--va-border)' }}
            >
              Toutes les qualifications
            </Link>
            <Link
              to={`/projects/${projectId}/enriched`}
              className="text-xs font-semibold px-3 py-2.5 rounded-xl"
              style={{ background: 'var(--va-surface)', color: 'var(--va-text-secondary)', border: '1px solid var(--va-border)' }}
            >
              Enrichissement IA
            </Link>
            <button
              onClick={() => refetch()}
              className="text-xs font-semibold px-3 py-2.5 rounded-xl"
              style={{ background: 'var(--va-surface)', color: 'var(--va-text-secondary)', border: '1px solid var(--va-border)' }}
            >
              Actualiser
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
          <div style={{ ...cardStyle, padding: '1rem' }}>
            <p className="text-xs mb-1" style={{ color: 'var(--va-text-muted)' }}>À examiner (total)</p>
            <p className="text-2xl font-bold" style={{ color: 'var(--va-warning)' }}>{data?.total ?? '—'}</p>
          </div>
          <div style={{ ...cardStyle, padding: '1rem' }}>
            <p className="text-xs mb-1" style={{ color: 'var(--va-text-muted)' }}>En attente (page)</p>
            <p className="text-2xl font-bold" style={{ color: 'var(--va-warning)' }}>{counters.PENDING}</p>
          </div>
          <div style={{ ...cardStyle, padding: '1rem' }}>
            <p className="text-xs mb-1" style={{ color: 'var(--va-text-muted)' }}>Approuvés (page)</p>
            <p className="text-2xl font-bold" style={{ color: 'var(--va-success)' }}>{counters.APPROVED}</p>
          </div>
          <div style={{ ...cardStyle, padding: '1rem' }}>
            <p className="text-xs mb-1" style={{ color: 'var(--va-text-muted)' }}>Refusés (page)</p>
            <p className="text-2xl font-bold" style={{ color: 'var(--va-danger)' }}>{counters.REJECTED}</p>
          </div>
        </div>

        <div style={{ ...cardStyle, padding: '1rem', marginBottom: '1.5rem' }}>
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              setSearch(searchInput.trim());
              setPage(1);
            }}
          >
            <input
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder="Rechercher un titre, une source, une URL…"
              className="text-xs px-3 py-2 rounded-xl outline-none flex-1 min-w-[220px]"
              style={{ background: 'var(--va-surface-sunken)', color: 'var(--va-text)', border: '1px solid var(--va-border)' }}
            />
            <button
              type="submit"
              className="text-xs font-semibold px-4 py-2 rounded-xl"
              style={{ background: 'var(--va-border)', color: 'var(--va-text-secondary)', border: '1px solid var(--va-border-strong)' }}
            >
              Rechercher
            </button>
            {search && (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setSearchInput('');
                  setPage(1);
                }}
                className="text-xs px-2 py-2"
                style={{ color: 'var(--va-text-muted)' }}
              >
                Réinitialiser
              </button>
            )}
          </form>
        </div>

        <div style={{ ...cardStyle, overflow: 'hidden' }}>
          {isLoading ? (
            <div className="py-16 text-center text-sm" style={{ color: 'var(--va-text-muted)' }}>
              Chargement des documents à examiner…
            </div>
          ) : isError ? (
            <div className="py-16 text-center">
              <p className="text-sm font-medium mb-2" style={{ color: 'var(--va-danger)' }}>
                {formatApiError(error, 'Impossible de charger la file de validation.')}
              </p>
              <button
                onClick={() => refetch()}
                className="text-xs px-3 py-1.5 rounded-lg"
                style={{ background: 'var(--va-surface-sunken)', color: 'var(--va-text-secondary)', border: '1px solid var(--va-border)' }}
              >
                Réessayer
              </button>
            </div>
          ) : rows.length === 0 ? (
            <div className="py-16 text-center">
              <p className="text-4xl mb-3">✅</p>
              <p className="text-sm font-medium" style={{ color: 'var(--va-text-secondary)' }}>
                {search ? 'Aucun document ne correspond à la recherche' : 'Aucun document à examiner'}
              </p>
              <p className="text-xs mt-1" style={{ color: 'var(--va-text-muted)' }}>
                {search
                  ? 'Modifiez ou réinitialisez la recherche.'
                  : 'Les documents qualifiés REVIEW apparaîtront ici après le traitement.'}
              </p>
            </div>
          ) : (
            <>
              {rows.map((row) => (
                <button
                  key={row.id}
                  onClick={() => {
                    setSelectedId(row.id);
                    setComment('');
                  }}
                  className="w-full text-left px-5 py-4 hover:bg-violet-500/10 transition"
                  style={{ borderBottom: '1px solid var(--va-border)' }}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 mb-1">
                        <StatusBadge status={row.human_status} />
                        <span
                          className="text-[10px] px-2 py-0.5 rounded-md"
                          style={{ background: 'var(--va-surface-sunken)', color: 'var(--va-text-secondary)', border: '1px solid var(--va-border)' }}
                        >
                          Qualification auto : REVIEW
                        </span>
                        {row.enrichment_eligible && (
                          <span
                            className="text-[10px] px-2 py-0.5 rounded-md"
                            style={{
                              background: 'rgba(16,185,129,0.1)',
                              color: 'var(--va-success)',
                              border: '1px solid rgba(16,185,129,0.25)',
                            }}
                          >
                            Analyse IA autorisée
                          </span>
                        )}
                      </div>
                      <p className="text-sm font-semibold text-white leading-snug line-clamp-1">
                        {row.document?.title || row.document?.file_name || 'Sans titre'}
                      </p>
                      <p className="text-xs mt-0.5 line-clamp-1" style={{ color: 'var(--va-text-muted)' }}>
                        {row.document?.source_name || 'Source inconnue'}
                        {row.document?.pages ? ` · ${row.document.pages} page(s)` : ''}
                        {row.document?.extraction_status
                          ? ` · extraction : ${row.document.extraction_status}`
                          : ''}
                        {` · importé le ${formatDate(row.document?.published_at)}`}
                      </p>
                      {row.reasons?.[0]?.message && (
                        <p className="text-xs mt-1 line-clamp-1" style={{ color: 'var(--va-text-secondary)' }}>
                          Motif automatique : {row.reasons[0].message}
                        </p>
                      )}
                    </div>
                    <div className="text-right shrink-0">
                      <p className="text-xs font-semibold" style={{ color: 'var(--va-text)' }}>
                        Score de qualification : {Math.round((row.relevance_score ?? 0) * 100)} %
                      </p>
                      <p className="text-[10px] mt-1" style={{ color: 'var(--va-text-muted)' }}>
                        {formatDate(row.evaluated_at)}
                      </p>
                    </div>
                  </div>
                </button>
              ))}
              {data && data.pages > 1 && (
                <div className="px-5 py-4 flex items-center justify-between">
                  <button
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    disabled={page === 1}
                    className="text-xs px-3 py-1.5 rounded-lg"
                    style={{
                      background: 'var(--va-surface-sunken)',
                      color: page === 1 ? 'var(--va-text-muted)' : 'var(--va-text-secondary)',
                      border: '1px solid var(--va-border)',
                    }}
                  >
                    Précédent
                  </button>
                  <span className="text-xs" style={{ color: 'var(--va-text-muted)' }}>
                    Page {data.page} / {data.pages} · {data.total} document(s)
                  </span>
                  <button
                    onClick={() => setPage((p) => Math.min(data.pages, p + 1))}
                    disabled={page === data.pages}
                    className="text-xs px-3 py-1.5 rounded-lg"
                    style={{
                      background: 'var(--va-surface-sunken)',
                      color: page === data.pages ? 'var(--va-text-muted)' : 'var(--va-text-secondary)',
                      border: '1px solid var(--va-border)',
                    }}
                  >
                    Suivant
                  </button>
                </div>
              )}
            </>
          )}
        </div>

        <div style={{ ...cardStyle, padding: '1rem', marginTop: '1.5rem' }}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-white">Enrichissement IA</p>
              <p className="text-xs mt-0.5" style={{ color: 'var(--va-text-muted)' }}>
                Seuls les documents KEEP et les REVIEW approuvés sont analysés. Les REVIEW refusés,
                EXCLUDE et non qualifiés restent bloqués.
              </p>
            </div>
            <button
              onClick={() => enrichMutation.mutate()}
              disabled={enrichMutation.isPending || !!runningJob}
              className="text-sm font-semibold px-4 py-2 rounded-xl"
              style={{
                background:
                  enrichMutation.isPending || runningJob
                    ? '#D6CBFA'
                    : 'var(--gradient-soft)',
                color: enrichMutation.isPending || runningJob ? 'var(--va-text-muted)' : 'white',
                cursor: enrichMutation.isPending || runningJob ? 'not-allowed' : 'pointer',
              }}
            >
              {runningJob || enrichMutation.isPending
                ? 'Enrichissement en cours…'
                : 'Lancer l’analyse IA des documents autorisés'}
            </button>
          </div>
          {runningJob && (
            <p className="text-xs mt-2" style={{ color: 'var(--va-accent-text)' }}>
              Job en cours : {runningJob.processed ?? 0}/{runningJob.total ?? 0} traité(s) ·{' '}
              {runningJob.skipped ?? 0} ignoré(s) · {runningJob.failed ?? 0} erreur(s)
            </p>
          )}
        </div>
      </div>

      {selectedId && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background: 'rgba(0,0,0,0.8)' }}
          onClick={() => setSelectedId(null)}
        >
          <div
            onClick={(event) => event.stopPropagation()}
            style={{
              background: 'var(--va-surface)',
              border: '1px solid var(--va-border)',
              borderRadius: '1.25rem',
              maxWidth: '900px',
              width: '100%',
              maxHeight: '90vh',
              overflow: 'auto',
              padding: '2rem',
            }}
          >
            {detailLoading ? (
              <div className="py-16 text-center text-sm" style={{ color: 'var(--va-text-muted)' }}>
                Chargement du document…
              </div>
            ) : detailError || !detail ? (
              <div className="py-16 text-center">
                <p className="text-sm" style={{ color: 'var(--va-danger)' }}>
                  {formatApiError(detailErrorObj, 'Impossible de charger le détail du document.')}
                </p>
                <button
                  onClick={() => setSelectedId(null)}
                  className="mt-4 text-xs px-3 py-1.5 rounded-lg"
                  style={{ background: 'var(--va-surface-sunken)', color: 'var(--va-text-secondary)', border: '1px solid var(--va-border)' }}
                >
                  Fermer
                </button>
              </div>
            ) : (
              <>
                <div className="flex justify-between items-start gap-4 mb-4">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 mb-2">
                      <span
                        className="text-[10px] font-bold px-2 py-0.5 rounded-md"
                        style={{
                          background: 'rgba(251,191,36,0.12)',
                          color: 'var(--va-warning)',
                          border: '1px solid rgba(251,191,36,0.25)',
                        }}
                      >
                        Qualification automatique : REVIEW
                      </span>
                      <StatusBadge status={detail.review.status} />
                      {detail.enrichment_eligible && (
                        <span
                          className="text-[10px] font-bold px-2 py-0.5 rounded-md"
                          style={{
                            background: 'rgba(16,185,129,0.1)',
                            color: 'var(--va-success)',
                            border: '1px solid rgba(16,185,129,0.25)',
                          }}
                        >
                          Analyse IA autorisée
                        </span>
                      )}
                    </div>
                    <h2 className="text-lg font-bold text-white leading-tight">
                      {detail.document?.title || detail.document?.file_name || 'Sans titre'}
                    </h2>
                    <p className="text-xs mt-1" style={{ color: 'var(--va-text-muted)' }}>
                      {detail.document?.source_name || 'Source inconnue'} · importé le{' '}
                      {formatDate(detail.document?.published_at)} · config v
                      {detail.qualification.config_version}
                    </p>
                  </div>
                  <button
                    onClick={() => setSelectedId(null)}
                    style={{ color: 'var(--va-text-muted)', fontSize: '1.5rem', lineHeight: 1 }}
                  >
                    ×
                  </button>
                </div>

                <div className="flex flex-wrap gap-2 mb-4">
                  {detail.document?.raw_item_id && (
                    <a
                      href={`/api/uploads/raw-item/${detail.document.raw_item_id}/file`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-xs font-semibold px-3 py-2 rounded-xl"
                      style={{
                        background: 'rgba(165,119,255,0.1)',
                        color: 'var(--va-text-secondary)',
                        border: '1px solid rgba(165,119,255,0.25)',
                      }}
                    >
                      Ouvrir le PDF
                    </a>
                  )}
                  {detail.document?.article_url && (
                    <a
                      href={detail.document.article_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-xs font-semibold px-3 py-2 rounded-xl break-all"
                      style={{
                        background: 'var(--va-surface-sunken)',
                        color: 'var(--va-text-secondary)',
                        border: '1px solid var(--va-border)',
                      }}
                    >
                      Source d’origine
                    </a>
                  )}
                </div>

                <div className="grid sm:grid-cols-2 gap-3 mb-5">
                  <div style={{ background: 'var(--va-surface-sunken)', border: '1px solid var(--va-border)', borderRadius: '0.75rem', padding: '0.9rem' }}>
                    <p className="text-[10px] font-bold uppercase tracking-widest mb-1" style={{ color: 'var(--va-text-muted)' }}>
                      Qualification automatique (moteur)
                    </p>
                    <p className="text-sm font-semibold" style={{ color: 'var(--va-warning)' }}>
                      REVIEW — à examiner
                    </p>
                    <p className="text-xs mt-1" style={{ color: 'var(--va-text-secondary)' }}>
                      Score de qualification : {Math.round((detail.qualification.relevance_score ?? 0) * 100)} %
                      {' '}(score descriptif, distinct de la pertinence LLM)
                    </p>
                    <p className="text-xs mt-1" style={{ color: 'var(--va-text-muted)' }}>
                      {detail.qualification.reasons?.[0]?.message || 'Aucun motif enregistré.'}
                    </p>
                    <AiSecondOpinion projectId={projectId!} qualificationId={detail.qualification.id} />
                  </div>
                  <div style={{ background: 'var(--va-surface-sunken)', border: '1px solid var(--va-border)', borderRadius: '0.75rem', padding: '0.9rem' }}>
                    <p className="text-[10px] font-bold uppercase tracking-widest mb-1" style={{ color: 'var(--va-text-muted)' }}>
                      Décision de l’analyste
                    </p>
                    <p className="text-sm font-semibold" style={{ color: statusStyle[detail.review.status].color }}>
                      {statusStyle[detail.review.status].label}
                    </p>
                    {detail.review.current && (
                      <p className="text-xs mt-1" style={{ color: 'var(--va-text-secondary)' }}>
                        Par {detail.review.current.reviewer?.nom || 'analyste'} le{' '}
                        {formatDate(detail.review.current.created_at)}
                        {detail.review.current.comment ? ` — « ${detail.review.current.comment} »` : ''}
                      </p>
                    )}
                    {!detail.review.is_current && (
                      <p className="text-xs mt-1" style={{ color: 'var(--va-warning)' }}>
                        Cette qualification n’est plus la décision courante : rechargez la file.
                      </p>
                    )}
                  </div>
                </div>

                {detail.enriched_summary && (
                  <div className="mb-4">
                    <p className="text-[10px] font-bold uppercase tracking-widest mb-1.5" style={{ color: 'var(--va-text-muted)' }}>
                      Résumé du contenu
                    </p>
                    <p className="text-xs leading-relaxed" style={{ color: 'var(--va-text)' }}>
                      {detail.enriched_summary}
                    </p>
                  </div>
                )}

                {detail.document?.content_excerpt && (
                  <div className="mb-4">
                    <p className="text-[10px] font-bold uppercase tracking-widest mb-1.5" style={{ color: 'var(--va-text-muted)' }}>
                      Extrait
                    </p>
                    <p className="text-xs leading-relaxed" style={{ color: 'var(--va-text-secondary)' }}>
                      {detail.document.content_excerpt}
                    </p>
                  </div>
                )}

                <div className="mb-4">
                  <p className="text-[10px] font-bold uppercase tracking-widest mb-1.5" style={{ color: 'var(--va-text-muted)' }}>
                    Motifs du classement REVIEW
                  </p>
                  <div className="space-y-1.5">
                    {(detail.qualification.reasons || []).map((reason, index) => (
                      <div
                        key={`${reason.code}-${index}`}
                        className="text-xs px-3 py-2 rounded-lg"
                        style={{ background: 'var(--va-surface-sunken)', border: '1px solid var(--va-border)', color: 'var(--va-text-secondary)' }}
                      >
                        <span className="font-semibold" style={{ color: 'var(--va-text)' }}>
                          {reason.code}
                        </span>{' '}
                        — {reason.message}
                      </div>
                    ))}
                    {(!detail.qualification.reasons || detail.qualification.reasons.length === 0) && (
                      <p className="text-xs" style={{ color: 'var(--va-text-muted)' }}>Aucun motif enregistré.</p>
                    )}
                  </div>
                </div>

                <div className="grid sm:grid-cols-2 gap-4 mb-4">
                  <Chips label="Mots-clés requis détectés" values={detail.keywords.required} />
                  <Chips label="Mots-clés de contexte détectés" values={detail.keywords.context} />
                  <Chips label="Termes exclus détectés" values={detail.keywords.excluded} />
                  <Chips label="Périmètres détectés" values={detail.keywords.perimeters} />
                  <Chips label="Concurrents détectés" values={detail.keywords.competitors} />
                </div>

                <div className="grid sm:grid-cols-2 gap-4 mb-4">
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-widest mb-1.5" style={{ color: 'var(--va-text-muted)' }}>
                      Périmètre du projet
                    </p>
                    <p className="text-xs font-semibold text-white">{detail.project?.nom || '—'}</p>
                    {detail.project?.problematique && (
                      <p className="text-xs mt-1" style={{ color: 'var(--va-text-secondary)' }}>
                        {detail.project.problematique}
                      </p>
                    )}
                    <div className="flex flex-wrap gap-1.5 mt-2">
                      {(detail.project?.perimeters || []).map((p) => (
                        <span
                          key={p.id}
                          className="text-[10px] px-2 py-0.5 rounded-md"
                          style={{ background: 'var(--va-surface-sunken)', color: 'var(--va-text)', border: '1px solid var(--va-border)' }}
                        >
                          {p.type === 'GEOGRAPHIC' ? 'Géo' : 'Sectoriel'} : {p.name || p.value}
                        </span>
                      ))}
                    </div>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-widest mb-1.5" style={{ color: 'var(--va-text-muted)' }}>
                      Hypothèse / question de veille
                    </p>
                    {detail.context.hypothesis && (
                      <p className="text-xs" style={{ color: 'var(--va-text)' }}>
                        Hypothèse : {detail.context.hypothesis.content}
                      </p>
                    )}
                    {detail.context.plan_question && (
                      <p className="text-xs mt-1" style={{ color: 'var(--va-text-secondary)' }}>
                        Question : {detail.context.plan_question}
                      </p>
                    )}
                    {!detail.context.hypothesis && !detail.context.plan_question && (
                      <p className="text-xs" style={{ color: 'var(--va-text-muted)' }}>Non disponible.</p>
                    )}
                  </div>
                </div>

                {detail.document?.content_clean && (
                  <details className="mb-4">
                    <summary className="text-xs font-semibold cursor-pointer" style={{ color: 'var(--va-text-secondary)' }}>
                      Texte extrait ({detail.document.content_clean.length} caractères)
                    </summary>
                    <pre
                      className="mt-2 text-xs whitespace-pre-wrap max-h-64 overflow-auto p-3 rounded-lg"
                      style={{ background: 'var(--va-surface-sunken)', color: 'var(--va-text-secondary)', border: '1px solid var(--va-border)' }}
                    >
                      {detail.document.content_clean}
                    </pre>
                  </details>
                )}

                <div className="mb-5">
                  <p className="text-[10px] font-bold uppercase tracking-widest mb-2" style={{ color: 'var(--va-text-muted)' }}>
                    Historique des décisions humaines ({detail.review.history.length})
                  </p>
                  {detail.review.history.length === 0 ? (
                    <p className="text-xs" style={{ color: 'var(--va-text-muted)' }}>Aucune décision humaine enregistrée.</p>
                  ) : (
                    <div className="space-y-1.5">
                      {detail.review.history.map((entry) => (
                        <div
                          key={entry.id}
                          className="text-xs px-3 py-2 rounded-lg flex flex-wrap items-center justify-between gap-2"
                          style={{ background: 'var(--va-surface-sunken)', border: '1px solid var(--va-border)' }}
                        >
                          <span style={{ color: entry.decision === 'APPROVED' ? 'var(--va-success)' : 'var(--va-danger)' }}>
                            {entry.decision === 'APPROVED' ? 'Approuvé' : 'Refusé'} par{' '}
                            {entry.reviewer?.nom || 'analyste'}
                          </span>
                          <span style={{ color: 'var(--va-text-muted)' }}>{formatDate(entry.created_at)}</span>
                          {entry.comment && (
                            <span className="w-full" style={{ color: 'var(--va-text-secondary)' }}>
                              Motif : {entry.comment}
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {detail.review.can_review && canDecide && (
                  <div className="border-t border-[var(--va-border)] pt-4">
                    <label className="block text-xs font-semibold mb-1.5" style={{ color: 'var(--va-text-secondary)' }}>
                      Motif / commentaire (obligatoire pour un refus)
                    </label>
                    <textarea
                      ref={commentRef}
                      aria-label="Motif ou commentaire"
                      aria-invalid={reasonMissing}
                      value={comment}
                      onChange={(event) => {
                        setComment(event.target.value);
                        setReasonMissing(false);
                      }}
                      rows={3}
                      placeholder="Ex. : document pertinent pour l’hypothèse H1 malgré un score faible."
                      className="w-full text-xs px-3 py-2 rounded-xl outline-none"
                      style={{
                        background: 'var(--va-surface-sunken)',
                        color: 'var(--va-text)',
                        border: '1px solid var(--va-border)',
                        resize: 'vertical',
                      }}
                    />
                    <div className="flex flex-wrap gap-2 mt-3">
                      <button
                        onClick={() => handleDecision('approve')}
                        disabled={busy}
                        className="text-xs font-semibold px-4 py-2.5 rounded-xl"
                        style={{
                          background: busy ? 'var(--va-border)' : 'linear-gradient(135deg,#059669,#34d399)',
                          color: busy ? 'var(--va-text-muted)' : 'white',
                          cursor: busy ? 'not-allowed' : 'pointer',
                        }}
                      >
                        {approveMutation.isPending ? 'Approbation…' : 'Approuver pour analyse'}
                      </button>
                      <button
                        onClick={() => handleDecision('reject')}
                        disabled={busy}
                        className="text-xs font-semibold px-4 py-2.5 rounded-xl"
                        style={{
                          background: busy ? 'var(--va-border)' : 'rgba(239,68,68,0.12)',
                          color: busy ? 'var(--va-text-muted)' : 'var(--va-danger)',
                          border: '1px solid rgba(239,68,68,0.3)',
                          cursor: busy ? 'not-allowed' : 'pointer',
                        }}
                      >
                        {rejectMutation.isPending ? 'Refus…' : 'Refuser'}
                      </button>
                    </div>
                    {reasonMissing && (
                      <p role="alert" className="text-sm mt-2" style={{ color: 'var(--va-danger)' }}>
                        Écrivez le motif du refus dans le champ ci-dessus, puis cliquez sur « Refuser ».
                      </p>
                    )}
                    {rejectMutation.isError && (
                      <p role="alert" className="text-sm mt-2" style={{ color: 'var(--va-danger)' }}>
                        {formatApiError(rejectMutation.error, 'Impossible de refuser ce document.')}
                      </p>
                    )}
                  </div>
                )}
                {detail.review.can_review && !canDecide && (
                  <p className="text-xs border-t border-[var(--va-border)] pt-4" style={{ color: 'var(--va-warning)' }}>
                    Votre rôle est en lecture seule : vous pouvez consulter le document mais pas
                    enregistrer de décision.
                  </p>
                )}
                {!detail.review.can_review && detail.qualification.decision === 'EXCLUDE' && (
                  <p className="text-xs border-t border-[var(--va-border)] pt-4" style={{ color: 'var(--va-warning)' }}>
                    Document EXCLUDE : aucune validation directe n’est possible. Utilisez la
                    re-qualification explicite depuis l’écran Qualification pour le réexaminer.
                  </p>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </Layout>
  );
}
