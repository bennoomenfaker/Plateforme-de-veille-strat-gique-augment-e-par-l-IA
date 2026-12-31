import { useState, useEffect, useRef, useCallback } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import Layout from '../../components/layout/Layout';
import FilterRulesSimulatorPanel from '../../components/collection/FilterRulesSimulatorPanel';
import N8nIntegrationPanel from '../../components/collection/N8nIntegrationPanel';
import { aiEnrichmentService, collectionPlanService, formatApiError, uploadService } from '../../services/api';

import type { CollectionJob, RawItem } from '../../types';

const SOURCE_TYPE_COLORS: Record<string, { bg: string; color: string; border: string }> = {
  RSS:    { bg: 'rgba(165,119,255,0.1)',  color: 'var(--va-text-secondary)', border: 'rgba(165,119,255,0.2)' },
  WEB:    { bg: 'rgba(16,185,129,0.1)', color: 'var(--va-success)', border: 'rgba(16,185,129,0.2)' },
  PDF:    { bg: 'rgba(239,68,68,0.1)',  color: 'var(--va-danger)', border: 'rgba(239,68,68,0.2)'  },
  UPLOAD: { bg: 'rgba(251,191,36,0.1)', color: 'var(--va-warning)', border: 'rgba(251,191,36,0.2)' },
};

const JOB_STATUS_STYLE: Record<string, { bg: string; color: string; border: string; label: string }> = {
  PENDING: { bg: 'rgba(251,191,36,0.1)',  color: 'var(--va-warning)', border: 'rgba(251,191,36,0.2)',  label: 'En attente'  },
  RUNNING: { bg: 'rgba(165,119,255,0.1)',  color: 'var(--va-text-secondary)', border: 'rgba(165,119,255,0.2)',  label: 'En cours'    },
  DONE:    { bg: 'rgba(16,185,129,0.1)',  color: 'var(--va-success)', border: 'rgba(16,185,129,0.2)',  label: 'Terminé'     },
  PARTIAL: { bg: 'rgba(245,158,11,0.1)', color: 'var(--va-warning)', border: 'rgba(245,158,11,0.25)', label: 'Partiel'     },
  FAILED:  { bg: 'rgba(239,68,68,0.1)',   color: 'var(--va-danger)', border: 'rgba(239,68,68,0.2)',   label: 'Échoué'      },
};

// ─── Lot 2 : état de synchronisation incrémentale par source ────────────────
// Source de vérité : `CollectionPlanSource.metadata.sync_state` (backend)
// et `CollectionJob.logs.sources[]` pour l'historique des runs.
type SyncStateView = {
  last_outcome?: string | null;
  last_success_at?: string | null;
  last_failure_at?: string | null;
  last_error?: string | null;
  consecutive_failures?: number;
  last_items_count?: number | null;
  runs_total?: number;
};

function syncStateOf(source: any): SyncStateView | null {
  const state = source?.metadata?.sync_state;
  return state && typeof state === 'object' ? state : null;
}

function syncBadge(state: SyncStateView | null): { label: string; color: string; bg: string; border: string } | null {
  if (!state) return null;
  if (state.last_outcome === 'FAILED') {
    const n = state.consecutive_failures ?? 0;
    return {
      label: n > 1 ? `Échec ×${n}` : 'Échec',
      color: 'var(--va-danger)',
      bg: 'rgba(239,68,68,0.1)',
      border: 'rgba(239,68,68,0.25)',
    };
  }
  if (state.last_outcome === 'NOT_MODIFIED') {
    return {
      label: 'Inchangé (304)',
      color: 'var(--va-text-secondary)',
      bg: 'rgba(148,163,184,0.1)',
      border: 'rgba(148,163,184,0.25)',
    };
  }
  if (state.last_outcome === 'SUCCESS') {
    return {
      label: 'Synchronisé',
      color: 'var(--va-success)',
      bg: 'rgba(16,185,129,0.1)',
      border: 'rgba(16,185,129,0.25)',
    };
  }
  return null;
}

function syncDetailText(state: SyncStateView | null): string | null {
  if (!state) return null;
  const parts: string[] = [];
  const fmt = (iso: string) =>
    new Date(iso).toLocaleDateString('fr-FR', {
      day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
    });
  if (state.last_success_at) parts.push(`Dernier succès : ${fmt(state.last_success_at)}`);
  if (state.last_items_count !== null && state.last_items_count !== undefined) {
    parts.push(`${state.last_items_count} élément(s) au dernier run`);
  }
  if (state.last_failure_at) parts.push(`Dernier échec : ${fmt(state.last_failure_at)}`);
  if (state.last_error) parts.push(state.last_error);
  return parts.length ? parts.join(' · ') : null;
}

const SUGGESTED_RSS = [
  { label: 'TechCrunch IA',     url: 'https://techcrunch.com/category/artificial-intelligence/feed/' },
  { label: 'TechCrunch',        url: 'https://techcrunch.com/feed/' },
  { label: 'MIT Tech Review',   url: 'https://www.technologyreview.com/feed/' },
  { label: 'The Verge',         url: 'https://www.theverge.com/rss/index.xml' },
  { label: 'Wired',             url: 'https://www.wired.com/feed/rss' },
  { label: 'Les Echos Finance', url: 'https://www.lesechos.fr/rss/rss_finance_marches.xml' },
];

const cardStyle = {
  // CH-1A UI PR2 : tokens du design system (au lieu de hex en dur) —
  // surface Deep Violet, bordure lavande fine, rayon/ombre partagés.
  background: 'var(--va-surface)',
  border: '1px solid var(--va-border)',
  borderRadius: 'var(--va-radius-card)',
  boxShadow: 'var(--va-shadow-card)',
};

function isRetryableJob(job: CollectionJob): boolean {
  if (job.status === 'PENDING' || job.status === 'RUNNING') return false;
  const logs = job.logs as any;
  const sourceFailure = Array.isArray(logs?.sources) && logs.sources.some(
    (source: any) => source?.status === 'FAILED' || Number(source?.errors ?? 0) > 0,
  );
  return job.status === 'FAILED' || job.status === 'PARTIAL' ||
    sourceFailure || Number(logs?.failed ?? 0) > 0;
}

const inputStyle: React.CSSProperties = {
  background: 'var(--va-surface-sunken)',
  border: '1px solid var(--va-border)',
  color: 'var(--va-text)',
  borderRadius: 'var(--va-radius-control)',
  padding: '0.5rem 0.75rem',
  fontSize: '0.8125rem',
  outline: 'none',
  width: '100%',
};

/** Masque les paramètres sensibles d'une URL affichée (jamais de secret en clair). */
function displaySourceUrl(raw: string | null | undefined): string {
  if (!raw) return '';
  try {
    const u = new URL(raw);
    const sensitive = /^(api[_-]?key|apikey|token|access[_-]?token|secret|password|signature|sig|auth)$/i;
    let masked = false;
    u.searchParams.forEach((_v, k) => { if (sensitive.test(k)) masked = true; });
    if (!masked && !u.password) return raw;
    const params = new URLSearchParams(u.search);
    params.forEach((_v, k) => { if (sensitive.test(k)) params.set(k, '•••'); });
    u.search = params.toString();
    if (u.password) u.password = '•••';
    return u.toString();
  } catch {
    return raw;
  }
}

// ─── CH-1A UI PR3 : headers API personnalisés ─────────────────────────────
// Mêmes règles que le connecteur backend (collection.manager.ts) : nom token
// RFC 7230, valeur sans CRLF, headers de transport interdits. Le backend
// revalide à chaque collecte — l'UI ne fait qu'empêcher l'envoi invalide.
const FORBIDDEN_TRANSPORT_HEADERS = new Set(['host', 'content-length', 'transfer-encoding', 'connection']);
const HEADER_NAME_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

function validateApiHeaders(
  rows: Array<{ name: string; value: string }>,
  apiKeyHeaderName: string | null,
): string | null {
  const names = new Set<string>();
  const check = (name: string, value: string): string | null => {
    const n = name.trim();
    if (!n) return 'Nom de header vide.';
    if (!HEADER_NAME_RE.test(n)) return `Nom de header invalide : « ${n} ».`;
    if (FORBIDDEN_TRANSPORT_HEADERS.has(n.toLowerCase())) return `Header de transport interdit : ${n}.`;
    if (/[\r\n]/.test(value)) return `Valeur du header ${n} : retour à la ligne interdit (CRLF).`;
    const key = n.toLowerCase();
    if (names.has(key)) return `Header en double : ${n}.`;
    names.add(key);
    return null;
  };
  if (apiKeyHeaderName) {
    const err = check(apiKeyHeaderName, 'x');
    if (err) return err;
  }
  for (const row of rows) {
    if (!row.name.trim() && !row.value.trim()) continue;
    const err = check(row.name, row.value);
    if (err) return err;
  }
  return null;
}

function buildApiHeaders(source: {
  api_auth_mode: string;
  api_key_header_name: string;
  api_key: string;
  api_custom_headers: Array<{ name: string; value: string }>;
}): Record<string, string> | null {
  const headers: Record<string, string> = {};
  if (source.api_auth_mode === 'API_KEY_HEADER' && source.api_key.trim()) {
    headers[source.api_key_header_name.trim()] = source.api_key.trim();
  }
  for (const row of source.api_custom_headers) {
    const name = row.name.trim();
    if (name) headers[name] = row.value;
  }
  return Object.keys(headers).length ? headers : null;
}

export default function CollectionPlanDetailPage() {
  const { planId, projectId } = useParams<{ planId: string; projectId: string }>();
  const queryClient = useQueryClient();

  const [activeTab, setActiveTab] = useState<'overview' | 'filters' | 'jobs' | 'rawdata' | 'upload'>('overview');
  const [rawPage, setRawPage] = useState(1);
  const [running, setRunning] = useState(false);
  const [runMsg, setRunMsg] = useState('');
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadMsg, setUploadMsg] = useState('');
  const [uploadMsgType, setUploadMsgType] = useState<'success' | 'warning' | 'error'>('error');
  const [deletingPdfId, setDeletingPdfId] = useState<string | null>(null);
  const [showAddSource, setShowAddSource] = useState(false);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [collectionProgress, setCollectionProgress] = useState<{
    totalSources: number; processedSources: number; currentSource: string | null;
    collected: number; duplicates: number;
  } | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopCollectionPolling = useCallback(() => {
    if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; }
    setActiveJobId(null);
    setCollectionProgress(null);
  }, []);

  const [newSource, setNewSource] = useState({
    source_type: 'RSS',
    source_label: '',
    source_url: '',
    frequency: 'DAILY',
    api_key: '',
    api_method: 'GET',
    document_note: '',
    // CH-1A UI PR3 — authentification API professionnelle.
    api_auth_mode: 'NONE', // NONE | BEARER | API_KEY_HEADER
    api_key_header_name: 'X-API-Key',
    api_custom_headers: [] as Array<{ name: string; value: string }>,
    // CH-1A P1 — paramètres avancés (administrateur), masqués par défaut.
    rendering_mode: 'AUTO',
    api_pagination_mode: 'NONE',
    api_page_size: '',
    api_max_pages: '',
    api_resume: false,
  });
  const [showApiSecret, setShowApiSecret] = useState(false);
  const [showAdvancedSource, setShowAdvancedSource] = useState(false);
  const [addingSource, setAddingSource] = useState(false);
  const [addSourceMsg, setAddSourceMsg] = useState('');
  const [newKeyword, setNewKeyword] = useState('');
  const [newKeywordType, setNewKeywordType] = useState<'PRINCIPAL' | 'EXCLUDE'>('PRINCIPAL');
  const [addingKeyword, setAddingKeyword] = useState(false);
  const [editingPlan, setEditingPlan] = useState(false);
  const [planForm, setPlanForm] = useState({ question: '', frequency: 'ON_DEMAND', is_active: true });
  const [editingSourceId, setEditingSourceId] = useState<string | null>(null);
  const [sourceEditForm, setSourceEditForm] = useState({ source_label: '', source_url: '', frequency: 'DAILY' });
  const [secretReplaceForId, setSecretReplaceForId] = useState<string | null>(null);
  const [newSecretValue, setNewSecretValue] = useState('');
  const [confirmSecretValue, setConfirmSecretValue] = useState('');
  const [showNewSecret, setShowNewSecret] = useState(false);
  const [enrichMsg, setEnrichMsg] = useState('');

  // Queries
  const { data: plan, isLoading: planLoading } = useQuery({
    queryKey: ['collection-plan', planId],
    queryFn: () => collectionPlanService.getById(planId!).then(r => r.data),
    enabled: !!planId,
  });

  const { data: jobsData, refetch: refetchJobs } = useQuery({
    queryKey: ['jobs', planId],
    queryFn: () => collectionPlanService.getJobs(planId!).then(r => r.data),
    enabled: !!planId,
  });

  const { data: rawData, refetch: refetchRaw } = useQuery({
    queryKey: ['raw-items', planId, rawPage],
    queryFn: () => collectionPlanService.getRawItems(planId!, rawPage, 15).then(r => r.data),
    enabled: !!planId,
  });

  const { data: uploadsData, refetch: refetchUploads } = useQuery({
    queryKey: ['uploads', planId],
    queryFn: () => uploadService.getByPlan(planId!).then(r => r.data),
    enabled: !!planId,
  });

  // Mutations
  const removeSourceMutation = useMutation({
    mutationFn: (sourceId: string) => collectionPlanService.removeSource(sourceId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['collection-plan', planId] }),
  });

  const updatePlanMutation = useMutation({
    mutationFn: (payload: { question: string; frequency: string; is_active: boolean }) =>
      collectionPlanService.update(planId!, payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['collection-plan', planId] });
      setEditingPlan(false);
    },
    onError: (err) => setRunMsg(formatApiError(err, 'Erreur lors de la mise à jour du plan.')),
  });

  const updateSourceMutation = useMutation({
    mutationFn: ({ sourceId, data }: { sourceId: string; data: { source_label: string; source_url?: string; frequency: string } }) =>
      collectionPlanService.updateSource(planId!, sourceId, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['collection-plan', planId] });
      setEditingSourceId(null);
      setAddSourceMsg('Source mise à jour avec succès');
    },
    onError: (err) => setAddSourceMsg(formatApiError(err, 'Erreur lors de la modification de la source.')),
  });

  const replaceSecretMutation = useMutation({
    mutationFn: ({ sourceId, newSecret }: { sourceId: string; newSecret: string }) =>
      collectionPlanService.replaceSourceSecret(planId!, sourceId, newSecret),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['collection-plan', planId] });
      setSecretReplaceForId(null);
      setNewSecretValue('');
      setConfirmSecretValue('');
      setShowNewSecret(false);
      setAddSourceMsg('Secret API remplacé avec succès');
    },
    onError: (err) => setAddSourceMsg(formatApiError(err, 'Erreur lors du remplacement du secret API.')),
  });

  const enrichPlanMutation = useMutation({
    mutationFn: () => aiEnrichmentService.enrichByPlan(planId!),
    onSuccess: (res) => {
      const d = res.data ?? {};
      setEnrichMsg(
        d.message || `Enrichissement lancé : ${d.processed ?? 0} traité(s), ${d.skipped ?? 0} ignoré(s), ${d.failed ?? 0} erreur(s).`,
      );
      setTimeout(() => setEnrichMsg(''), 8000);
    },
    onError: (err) => setEnrichMsg(formatApiError(err, "Erreur lors de l'enrichissement du plan.")),
  });

  const removeKeywordMutation = useMutation({
    mutationFn: (keywordId: string) => collectionPlanService.removeKeyword(keywordId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['collection-plan', planId] }),
  });

  const deletePdfMutation = useMutation({
    mutationFn: (rawItemId: string) => uploadService.deletePdf(rawItemId),
    onSuccess: async () => {
      await Promise.all([
        refetchUploads(),
        refetchRaw(),
        queryClient.invalidateQueries({ queryKey: ['raw-items', planId] }),
      ]);
      setUploadMsg('PDF supprimé avec succès');
    },
    onError: (e: any) => {
      setUploadMsg(e.response?.data?.message || 'Erreur lors de la suppression');
    },
    onSettled: () => setDeletingPdfId(null),
  });

  // Handlers
  const handleAddSource = async () => {
    const type = newSource.source_type.toUpperCase();
    if (!newSource.source_label.trim()) {
      setAddSourceMsg('Le libellé est obligatoire');
      return;
    }
    if ((type === 'RSS' || type === 'WEB' || type === 'PDF' || type === 'API') && !newSource.source_url.trim()) {
      setAddSourceMsg('URL obligatoire pour ce type de source');
      return;
    }
    // CH-1A UI PR3 : validation des headers personnalisés AVANT envoi
    // (mêmes règles que le connecteur backend) — jamais de CRLF ni de
    // header de transport (Host, Content-Length...) contournable en UI.
    const headerError = validateApiHeaders(newSource.api_custom_headers, newSource.api_auth_mode === 'API_KEY_HEADER' ? newSource.api_key_header_name : null);
    if (headerError) {
      setAddSourceMsg(headerError);
      return;
    }
    setAddingSource(true);
    setAddSourceMsg('');
    try {
      const apiHeaders = buildApiHeaders(newSource);
      await collectionPlanService.addSource(planId!, {
        source_type: type,
        source_label: newSource.source_label.trim(),
        source_url: newSource.source_url.trim() || undefined,
        frequency: newSource.frequency,
        // Bearer uniquement : le backend pose Authorization: Bearer <token>.
        // En API-Key header, le secret part dans api_headers (jamais api_key).
        api_key: newSource.api_auth_mode === 'BEARER' && newSource.api_key.trim() ? newSource.api_key.trim() : undefined,
        api_method: newSource.api_method,
        metadata:
          type === 'API'
            ? {
                ...(newSource.api_auth_mode === 'BEARER' && newSource.api_key.trim()
                  ? { api_key: newSource.api_key.trim() }
                  : {}),
                api_method: newSource.api_method,
                ...(apiHeaders ? { api_headers: apiHeaders } : {}),
                ...(newSource.api_pagination_mode !== 'NONE'
                  ? {
                      api_pagination: {
                        mode: newSource.api_pagination_mode,
                        pageSize: newSource.api_page_size ? Number(newSource.api_page_size) : undefined,
                        maxPages: newSource.api_max_pages ? Number(newSource.api_max_pages) : undefined,
                        resume: newSource.api_resume,
                      },
                    }
                  : {}),
              }
            : type === 'WEB'
              ? { renderingMode: newSource.rendering_mode }
              : type === 'DOCUMENT'
                ? { document_note: newSource.document_note }
                : undefined,
      });
      setNewSource({ source_type: 'RSS', source_label: '', source_url: '', frequency: 'DAILY', api_key: '', api_method: 'GET', document_note: '', api_auth_mode: 'NONE', api_key_header_name: 'X-API-Key', api_custom_headers: [], rendering_mode: 'AUTO', api_pagination_mode: 'NONE', api_page_size: '', api_max_pages: '', api_resume: false }); setShowAdvancedSource(false); setShowApiSecret(false);
      setShowAddSource(false);
      setAddSourceMsg('Source ajoutee avec succes');
      queryClient.invalidateQueries({ queryKey: ['collection-plan', planId] });
    } catch (e: any) {
      setAddSourceMsg(e.response?.data?.message || 'Erreur lors de l\'ajout');
    } finally {
      setAddingSource(false);
    }
  };

  const handleAddKeyword = async () => {
    if (!newKeyword.trim()) return;
    setAddingKeyword(true);
    try {
      await collectionPlanService.addKeyword(planId!, {
        keyword: newKeyword.trim(),
        keyword_type: newKeywordType,
      });
      setNewKeyword('');
      queryClient.invalidateQueries({ queryKey: ['collection-plan', planId] });
    } catch (e: any) {
      console.error(e);
    } finally {
      setAddingKeyword(false);
    }
  };

  // Polling dédié pour le progress de la collecte
  useEffect(() => {
    if (!running) return;
    let cancelled = false;
    let retries = 0;

    const poll = async () => {
      try {
        const res = await collectionPlanService.getJobs(planId!);
        const allJobs: CollectionJob[] = Array.isArray(res.data) ? res.data : [];
        const liveJob = allJobs.find(j => j.status === 'RUNNING');
        if (cancelled) return;

        if (liveJob) {
          setActiveJobId(liveJob.id);
          const p = liveJob.logs as any;
          if (p?.progress) {
            setCollectionProgress({
              totalSources: p.progress.totalSources,
              processedSources: p.progress.processedSources,
              currentSource: p.progress.currentSource,
              collected: p.collected ?? 0,
              duplicates: p.duplicates ?? 0,
            });
          }
          // Job already done between polls
          if (liveJob.status === 'DONE' || liveJob.status === 'PARTIAL' || liveJob.status === 'FAILED') {
            stopCollectionPolling();
            setRunning(false);
            setRunMsg(
              liveJob.status === 'PARTIAL'
                ? `Collecte partielle : ${p?.collected ?? 0} article(s), ${p?.failed ?? 0} échec(s) source/item.`
                : liveJob.status === 'DONE'
                  ? `${p?.collected ?? 0} article(s) collecté(s), ${p?.duplicates ?? 0} doublon(s) ignoré(s)`
                  : 'Erreur lors de la collecte'
            );
            await refetchJobs();
            await refetchRaw();
            return;
          }
          // Found the RUNNING job — switch to fast polling
          if (pollRef.current) clearInterval(pollRef.current);
          pollRef.current = setInterval(async () => {
            if (cancelled) { if (pollRef.current) clearInterval(pollRef.current); return; }
            try {
              const r2 = await collectionPlanService.getJobById(liveJob.id);
              const j = r2.data;
              if (!j) { stopCollectionPolling(); return; }
              const lp = j.logs as any;
              if (lp?.progress) {
                setCollectionProgress({
                  totalSources: lp.progress.totalSources,
                  processedSources: lp.progress.processedSources,
                  currentSource: lp.progress.currentSource,
                  collected: lp.collected ?? 0,
                  duplicates: lp.duplicates ?? 0,
                });
              }
              if (j.status === 'DONE' || j.status === 'PARTIAL' || j.status === 'FAILED') {
                if (pollRef.current) clearInterval(pollRef.current);
                stopCollectionPolling();
                setRunning(false);
                setRunMsg(
                  j.status === 'PARTIAL'
                    ? `Collecte partielle : ${lp?.collected ?? 0} article(s), ${lp?.failed ?? 0} échec(s) source/item.`
                    : j.status === 'DONE'
                      ? `${lp?.collected ?? 0} article(s) collecté(s), ${lp?.duplicates ?? 0} doublon(s) ignoré(s)`
                      : 'Erreur lors de la collecte'
                );
                await refetchJobs();
                await refetchRaw();
              }
            } catch { /* */ }
          }, 2000);
        } else {
          if (retries < 30) { retries++; setTimeout(poll, 1000); }
        }
      } catch {
        if (retries < 30) { retries++; setTimeout(poll, 1000); }
      }
    };
    poll();
    return () => { cancelled = true; if (pollRef.current) clearInterval(pollRef.current); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running, planId]);

  const handleRun = async () => {
    setRunning(true);
    setRunMsg('');
    try {
      const res = await collectionPlanService.run(planId!);
      const d = res.data;
      setRunMsg(`${d.collected} article(s) collecte(s), ${d.duplicates} doublon(s) ignore(s)`);
      await refetchJobs();
      await refetchRaw();
    } catch (e: any) {
      setRunMsg(e.response?.data?.message || 'Erreur lors de la collecte');
    } finally {
      setRunning(false);
    }
  };

  // Lot 3 : relance ciblée d'un job échoué. Le backend crée un nouveau job
  // qui ne recollete que les sources FAILED de l'original ; l'historique
  // et le sync_state des sources saines sont préservés.
  const handleRetryJob = async (jobId: string) => {
    setRunning(true);
    setRunMsg('');
    try {
      const res = await collectionPlanService.retryJob(jobId);
      const d = res.data;
      const scopeLabel = d.retry_scope === 'FULL_PLAN'
        ? 'ATTENTION : relance complète du plan'
        : d.retry_scope === 'TARGETED'
          ? 'Relance ciblée des sources en échec'
          : 'Relance existante réutilisée; périmètre historique non enregistré';
      const retried = Array.isArray(d.retry_source_ids) && d.retry_source_ids.length
        ? `Sources relancées : ${d.retry_source_ids.join(', ')}.`
        : d.retry_scope === 'FULL_PLAN' ? 'Toutes les sources du plan sont concernées.' : '';
      const omitted = Array.isArray(d.omitted_source_ids) && d.omitted_source_ids.length
        ? ` Sources omises (supprimées ou absentes du plan) : ${d.omitted_source_ids.join(', ')}.`
        : '';
      const replay = d.idempotent_replay ? 'Demande répétée : aucun nouveau job n’a été créé. ' : '';
      setRunMsg(
        `${replay}${scopeLabel}. Job ${d.job_id} (${d.status}) : ${d.collected} article(s), ${d.duplicates} doublon(s), ${d.failed} échec(s). ${retried}${omitted}`,
      );
      await refetchJobs();
      await refetchRaw();
    } catch (e: any) {
      const payload = e.response?.data;
      const errorMessage = typeof payload?.message === 'string'
        ? payload.message
        : Array.isArray(payload?.message) ? payload.message.join(', ')
          : 'Échec de la relance. Vérifiez les sources du job d’origine puis réessayez.';
      const omitted = Array.isArray(payload?.omitted_source_ids) && payload.omitted_source_ids.length
        ? ` Sources omises : ${payload.omitted_source_ids.join(', ')}.`
        : '';
      const scopeWarning = payload?.retry_scope === 'FULL_PLAN'
        ? ' La demande concernait tout le plan.'
        : '';
      setRunMsg(`${errorMessage}${scopeWarning}${omitted}`);
    } finally {
      setRunning(false);
    }
  };

  const handleUpload = async () => {
    if (!uploadFile || !planId) return;
    setUploading(true);
    setUploadMsg('');
    try {
      const res = await uploadService.uploadPdf(planId, uploadFile);
      const d = res.data;
      const extraction = d.extraction;
      if (d.duplicate) {
        setUploadMsg('Ce fichier existe déjà dans ce plan : aucun nouvel exemplaire n’a été créé.');
        setUploadMsgType('warning');
      } else if (extraction?.status === 'DONE') {
        setUploadMsg(
          `Document importé; texte extrait (${extraction.pages ?? 1} page(s), ${(extraction.characters ?? 0).toLocaleString('fr-FR')} caractères)${extraction.truncated ? ' — texte tronqué à la limite autorisée.' : ''}`,
        );
        setUploadMsgType('success');
      } else if (extraction?.ocr_required) {
        setUploadMsg(
          'Document importé, mais aucune couche texte exploitable n’a été détectée : une OCR est nécessaire avant l’analyse. Le fichier original est conservé.',
        );
        setUploadMsgType('warning');
      } else {
        setUploadMsg(
          `Document importé, mais aucun texte exploitable n’a été extrait (statut ${extraction?.status || 'inconnu'}${extraction?.reason ? ` · ${extraction.reason}` : ''}) : ${extraction?.message || 'motif non communiqué'}. Le fichier original est conservé.`,
        );
        setUploadMsgType('warning');
      }
      setUploadFile(null);
      await refetchUploads();
      await refetchRaw();
    } catch (e: any) {
      // Messages antivirus explicites (CH-3) : un scan non confirmé n'est
      // jamais présenté comme un succès. Le backend renvoie un `status`
      // (INFECTED / AV_UNAVAILABLE / SCAN_FAILED) avec un message métier.
      const avStatus = e.response?.data?.status;
      const avMessage =
        avStatus === 'INFECTED'
          ? 'Document bloqué : analyse antivirus positive. Le fichier n’a pas été importé.'
          : avStatus === 'AV_UNAVAILABLE'
            ? 'Analyse antivirus indisponible : le document n’a pas été importé. Réessayez plus tard.'
            : avStatus === 'SCAN_FAILED'
              ? 'Échec de l’analyse antivirus : le document n’a pas été importé.'
              : null;
      setUploadMsg(avMessage || e.response?.data?.message || 'Erreur upload');
      setUploadMsgType('error');
    } finally {
      setUploading(false);
    }
  };

  const handleDeletePdf = (rawItemId: string, title?: string | null) => {
    const label = title || 'ce PDF';
    if (!confirm(`Supprimer « ${label} » ? Cette action est irréversible.`)) return;
    setDeletingPdfId(rawItemId);
    deletePdfMutation.mutate(rawItemId);
  };

  const formatDate = (d?: string) => {
    if (!d) return '—';
    return new Date(d).toLocaleDateString('fr-FR', {
      day: '2-digit', month: '2-digit', year: 'numeric',
      hour: '2-digit', minute: '2-digit',
    });
  };

  const formatDuration = (start?: string, end?: string) => {
    if (!start || !end) return '—';
    const ms = new Date(end).getTime() - new Date(start).getTime();
    if (ms < 1000) return `${ms}ms`;
    return `${(ms / 1000).toFixed(1)}s`;
  };

  const jobs: CollectionJob[] = Array.isArray(jobsData) ? jobsData : [];
  const rawItems: RawItem[] = rawData?.data || [];
  const uploads: RawItem[] = Array.isArray(uploadsData) ? uploadsData : Array.isArray(uploadsData?.data) ? uploadsData.data : [];

  const tabs: Array<{ key: typeof activeTab; label: string }> = [
    { key: 'overview', label: 'Vue d\'ensemble'                         },
    { key: 'filters',  label: 'Règles & simulation'                    },
    { key: 'jobs',     label: `Jobs (${jobs.length})`                   },
    { key: 'rawdata',  label: `Donnees collectees (${rawData?.total || 0})` },
    { key: 'upload',   label: `Documents (${uploads.length})`           },
  ];

  if (planLoading) {
    return (
      <Layout>
        <div className="p-8 text-sm" style={{ color: 'var(--va-text-muted)' }}>Chargement...</div>
      </Layout>
    );
  }

  if (!plan) {
    return (
      <Layout>
        <div className="p-8 text-sm" style={{ color: 'var(--va-danger)' }}>Plan introuvable</div>
      </Layout>
    );
  }

  return (
    <Layout>
      <div className="p-4 sm:p-8 max-w-6xl mx-auto">

        {/* Breadcrumb */}
        <div className="flex items-center gap-2 mb-6 text-xs" style={{ color: 'var(--va-text-muted)' }}>
          <Link to="/projects" className="hover:text-white transition">Projets</Link>
          <span>/</span>
          <Link to={`/projects/${projectId}`} className="hover:text-white transition">Projet</Link>
          <span>/</span>
          <span style={{ color: 'var(--va-text)' }}>Plan de collecte</span>
        </div>

        {/* Header */}
        <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4 mb-8">
          <div className="flex-1 min-w-0">
            {editingPlan ? (
              <div className="space-y-2.5 max-w-2xl p-4 rounded-xl border" style={{ background: 'var(--va-surface)', borderColor: 'var(--va-border)' }}>
                <input
                  value={planForm.question}
                  onChange={e => setPlanForm({ ...planForm, question: e.target.value })}
                  style={inputStyle}
                  placeholder="Question de veille du plan"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={planForm.frequency}
                    onChange={e => setPlanForm({ ...planForm, frequency: e.target.value })}
                    style={{ ...inputStyle, width: 'auto' }}
                  >
                    <option value="ON_DEMAND">À la demande</option>
                    <option value="DAILY">Quotidienne</option>
                    <option value="WEEKLY">Hebdomadaire</option>
                    <option value="MONTHLY">Mensuelle</option>
                  </select>
                  <label className="flex items-center gap-1.5 text-xs text-[var(--va-text)] px-2">
                    <input
                      type="checkbox"
                      checked={planForm.is_active}
                      onChange={e => setPlanForm({ ...planForm, is_active: e.target.checked })}
                    />
                    Plan actif
                  </label>
                  <button
                    type="button"
                    disabled={updatePlanMutation.isPending || !planForm.question.trim()}
                    onClick={() => updatePlanMutation.mutate({
                      question: planForm.question.trim(),
                      frequency: planForm.frequency,
                      is_active: planForm.is_active,
                    })}
                    className="text-xs font-semibold px-3 py-1.5 rounded-lg cursor-pointer disabled:opacity-50"
                    style={{ background: '#A577FF', color: 'white' }}
                  >
                    {updatePlanMutation.isPending ? 'Enregistrement…' : 'Enregistrer'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingPlan(false)}
                    className="text-xs px-3 py-1.5 rounded-lg border cursor-pointer"
                    style={{ borderColor: 'var(--va-border)', color: 'var(--va-text-secondary)' }}
                  >
                    Annuler
                  </button>
                </div>
              </div>
            ) : (
              <>
                <h1 className="text-xl font-bold text-white mb-3 leading-snug max-w-3xl">
                  {plan.question}
                </h1>
                <div className="flex flex-wrap items-center gap-3">
                  <span className="text-xs px-2.5 py-1 rounded-full font-semibold"
                    style={{ background: 'rgba(165,119,255,0.12)', color: 'var(--va-text-secondary)', border: '1px solid rgba(165,119,255,0.25)' }}>
                    {plan.frequency}
                  </span>
                  <span className="text-xs px-2.5 py-1 rounded-full font-semibold"
                    style={plan.is_active
                      ? { background: 'rgba(16,185,129,0.1)', color: 'var(--va-success)', border: '1px solid rgba(16,185,129,0.2)' }
                      : { background: 'rgba(107,114,128,0.1)', color: 'var(--va-text-secondary)', border: '1px solid rgba(107,114,128,0.2)' }
                    }>
                    {plan.is_active ? 'Actif' : 'Inactif'}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setPlanForm({
                        question: plan.question ?? '',
                        frequency: plan.frequency ?? 'ON_DEMAND',
                        is_active: plan.is_active !== false,
                      });
                      setEditingPlan(true);
                    }}
                    className="text-xs font-medium px-2.5 py-1 rounded-lg border cursor-pointer hover:text-white"
                    style={{ borderColor: 'var(--va-border)', color: 'var(--va-text-secondary)' }}
                  >
                    Modifier le plan
                  </button>
                  {plan.last_run_at && (
                    <span className="text-xs" style={{ color: 'var(--va-text-secondary)' }}>
                      Dernier run : {formatDate(plan.last_run_at)}
                    </span>
                  )}
                  {plan.next_run_at && (
                    <span className="text-xs" style={{ color: 'var(--va-text-secondary)' }}>
                      Prochain : {formatDate(plan.next_run_at)}
                    </span>
                  )}
                </div>
              </>
            )}
          </div>

          {/* Boutons Lancer collecte & Enrichir */}
          <div className="flex flex-col items-start lg:items-end gap-2 shrink-0">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => enrichPlanMutation.mutate()}
                disabled={enrichPlanMutation.isPending}
                className="flex items-center gap-2 text-sm font-semibold px-4 py-2.5 rounded-xl border transition cursor-pointer disabled:opacity-50"
                style={{
                  background: 'rgba(16,185,129,0.1)',
                  color: 'var(--va-success)',
                  borderColor: 'rgba(16,185,129,0.3)',
                }}>
                {enrichPlanMutation.isPending ? 'Enrichissement…' : 'Enrichir ce plan (IA)'}
              </button>
              <button
                onClick={handleRun}
                disabled={running}
                className="flex items-center gap-2 text-sm font-bold px-5 py-2.5 rounded-xl transition"
                style={{
                  background: running ? 'var(--va-border)' : '#A577FF',
                  color: running ? 'var(--va-text-muted)' : 'white',
                  cursor: running ? 'not-allowed' : 'pointer',
                }}>
                {running ? (
                  <>
                    <svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/>
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"/>
                    </svg>
                    Collecte en cours...
                  </>
                ) : (
                  <>
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                        d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z"/>
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                        d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/>
                    </svg>
                    Lancer la collecte
                  </>
                )}
              </button>
            </div>
            {runMsg && (
              <p className="text-xs text-right max-w-xs"
                style={{ color: /Erreur|ATTENTION|échec/i.test(runMsg) ? 'var(--va-danger)' : 'var(--va-success)' }}>
                {runMsg}
              </p>
            )}
            {enrichMsg && (
              <p className="text-xs text-right max-w-xs"
                style={{ color: enrichMsg.includes('Erreur') ? 'var(--va-danger)' : 'var(--va-success)' }}>
                {enrichMsg}
              </p>
            )}
          </div>
        </div>

        {/* Progress bar collecte */}
        {running && collectionProgress && collectionProgress.totalSources > 0 && (
          <div className="mb-6 rounded-2xl p-5" style={{ background: 'var(--va-surface)', border: '1px solid var(--va-border)' }}>
            <div className="flex items-center justify-between mb-2">
              <p className="text-xs font-semibold" style={{ color: 'var(--va-text-secondary)' }}>
                Collecte en cours... {collectionProgress.currentSource && (
                  <span style={{ color: 'var(--va-text-muted)' }}>— {collectionProgress.currentSource}</span>
                )}
              </p>
              <span className="text-xs font-bold" style={{ color: 'var(--va-text-secondary)' }}>
                {Math.round((collectionProgress.processedSources / collectionProgress.totalSources) * 100)}%
              </span>
            </div>
            <div className="h-3 rounded-full overflow-hidden" style={{ background: 'var(--va-border)' }}>
              <div className="h-full rounded-full transition-all duration-500"
                style={{
                  width: `${Math.round((collectionProgress.processedSources / collectionProgress.totalSources) * 100)}%`,
                  background: 'linear-gradient(90deg,#A577FF,#C8AAFF)',
                }} />
            </div>
            <div className="flex items-center justify-between mt-2">
              <div className="flex gap-4 text-[10px]" style={{ color: 'var(--va-text-muted)' }}>
                <span>{collectionProgress.processedSources}/{collectionProgress.totalSources} sources</span>
                <span>{collectionProgress.collected} collectés</span>
                <span>{collectionProgress.duplicates} doublons</span>
              </div>
            </div>
          </div>
        )}

        {/* Stats */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-8">
          {[
            { label: 'Sources',            value: plan.sources?.length || 0,  color: 'var(--va-text-secondary)', bg: 'rgba(165,119,255,0.1)'  },
            { label: 'Mots-cles',          value: plan.keywords?.length || 0, color: 'var(--va-text-secondary)', bg: 'rgba(165,119,255,0.1)'  },
            { label: 'Jobs executes',      value: jobs.length,                color: 'var(--va-warning)', bg: 'rgba(251,191,36,0.1)'  },
            { label: 'Donnees collectees', value: rawData?.total || 0,        color: 'var(--va-success)', bg: 'rgba(16,185,129,0.1)'  },
          ].map((stat, i) => (
            <div key={i} className="p-4 rounded-2xl flex items-center gap-4"
              style={{ background: 'var(--va-surface)', border: '1px solid var(--va-border)' }}>
              <div className="w-12 h-12 rounded-xl flex items-center justify-center text-lg font-bold"
                style={{ background: stat.bg, color: stat.color }}>
                {stat.value}
              </div>
              <div>
                <p className="text-[10px] font-bold uppercase tracking-widest" style={{ color: 'var(--va-text-muted)' }}>
                  {stat.label}
                </p>
                <p className="text-sm font-semibold text-white">Total</p>
              </div>
            </div>
          ))}
        </div>

        {/* Onglets */}
        <div className="flex flex-wrap gap-2 mb-6">
          {tabs.map(tab => (
            <button
              key={tab.key}
              type="button"
              aria-pressed={activeTab === tab.key}
              onClick={() => setActiveTab(tab.key)}
              className="va-tab-button px-4 py-2 rounded-xl text-sm font-semibold transition"
              style={activeTab === tab.key
                ? { background: 'var(--gradient-soft)', color: 'white' }
                : { background: 'var(--va-surface)', color: 'var(--va-text-muted)', border: '1px solid var(--va-border)' }
              }>
              {tab.label}
            </button>
          ))}
        </div>

        {activeTab === 'filters' && planId && (
          <div key="filters" className="va-tab-panel">
            <FilterRulesSimulatorPanel planId={planId} />
          </div>
        )}

        {/* TAB: VUE D'ENSEMBLE */}
        {activeTab === 'overview' && (
          <div key="overview" className="va-tab-panel grid grid-cols-1 lg:grid-cols-2 gap-6">

            {/* Sources */}
            <div style={cardStyle} className="overflow-hidden">
              <div className="px-5 py-4 flex items-center justify-between"
                style={{ borderBottom: '1px solid var(--va-border)' }}>
                <h2 className="text-sm font-bold text-white">Sources configurees</h2>
                <div className="flex items-center gap-2">
                  <span className="text-xs px-2 py-0.5 rounded-full"
                    style={{ background: 'rgba(165,119,255,0.1)', color: 'var(--va-text-secondary)' }}>
                    {plan.sources?.length || 0}
                  </span>
                  <button
                    onClick={() => { setShowAddSource(!showAddSource); setAddSourceMsg(''); }}
                    className="text-xs font-bold px-3 py-1.5 rounded-lg transition"
                    style={{ background: 'var(--gradient-soft)', color: 'white' }}>
                    {showAddSource ? 'Fermer' : '+ Ajouter'}
                  </button>
                </div>
              </div>

              {/* Formulaire ajout source */}
              {showAddSource && (
                <div className="p-4" style={{ borderBottom: '1px solid var(--va-border)', background: 'rgba(165,119,255,0.03)' }}>
                  <p className="text-xs font-semibold mb-3" style={{ color: 'var(--va-text-secondary)' }}>
                    Nouvelle source
                  </p>
                  <div className="space-y-2 mb-3">
                    <select
                      value={newSource.source_type}
                      onChange={e => setNewSource({ ...newSource, source_type: e.target.value })}
                      style={inputStyle}>
                      <option value="RSS">RSS</option>
                      <option value="WEB">Web</option>
                      <option value="PDF">PDF (liens)</option>
                      <option value="API">API</option>
                      <option value="DOCUMENT">Document (upload manuel)</option>
                    </select>
                    <input
                      value={newSource.source_label}
                      onChange={e => setNewSource({ ...newSource, source_label: e.target.value })}
                      placeholder="Label (ex: TechCrunch)"
                      style={inputStyle}
                    />
                    {newSource.source_type !== 'DOCUMENT' && (
                      <input
                        value={newSource.source_url}
                        onChange={e => setNewSource({ ...newSource, source_url: e.target.value })}
                        placeholder={newSource.source_type === 'API' ? 'https://api.example.com/data' : 'https://example.com/feed/'}
                        style={inputStyle}
                      />
                    )}
                    {newSource.source_type === 'API' && (
                      <>
                        <select value={newSource.api_method} onChange={e => setNewSource({ ...newSource, api_method: e.target.value })} style={inputStyle}>
                          <option value="GET">GET</option>
                          <option value="POST">POST</option>
                        </select>
                        <select value={newSource.api_auth_mode} onChange={e => setNewSource({ ...newSource, api_auth_mode: e.target.value })} style={inputStyle} aria-label="Mode d'authentification API">
                          <option value="NONE">Sans authentification</option>
                          <option value="BEARER">Bearer Token (Authorization)</option>
                          <option value="API_KEY_HEADER">API Key dans un header</option>
                        </select>
                        {newSource.api_auth_mode === 'API_KEY_HEADER' && (
                          <input value={newSource.api_key_header_name} onChange={e => setNewSource({ ...newSource, api_key_header_name: e.target.value })} placeholder="Nom du header (ex. X-API-Key)" style={inputStyle} aria-label="Nom du header API Key" />
                        )}
                        {newSource.api_auth_mode !== 'NONE' && (
                          <div className="flex gap-2">
                            <input
                              type={showApiSecret ? 'text' : 'password'}
                              value={newSource.api_key}
                              onChange={e => setNewSource({ ...newSource, api_key: e.target.value })}
                              placeholder={newSource.api_auth_mode === 'BEARER' ? 'Token Bearer (enregistré côté serveur)' : 'Valeur secrète du header'}
                              style={inputStyle}
                              autoComplete="off"
                              aria-label="Secret API"
                            />
                            <button type="button" onClick={() => setShowApiSecret(v => !v)} className="text-[11px] px-2 rounded-lg border shrink-0 cursor-pointer" style={{ borderColor: 'var(--va-border-strong)', color: 'var(--va-text-secondary)' }} aria-pressed={showApiSecret}>
                              {showApiSecret ? 'Masquer' : 'Afficher'}
                            </button>
                          </div>
                        )}
                        <p className="text-[10px]" style={{ color: 'var(--va-text-muted)' }}>
                          Le secret est enregistré côté serveur et n’est jamais renvoyé par l’API.
                        </p>
                        {newSource.api_custom_headers.map((row, idx) => (
                          <div key={idx} className="flex gap-2">
                            <input value={row.name} onChange={e => setNewSource(s => ({ ...s, api_custom_headers: s.api_custom_headers.map((r, i) => i === idx ? { ...r, name: e.target.value } : r) }))} placeholder="X-Client-ID" style={inputStyle} aria-label="Nom du header personnalisé" />
                            <input value={row.value} onChange={e => setNewSource(s => ({ ...s, api_custom_headers: s.api_custom_headers.map((r, i) => i === idx ? { ...r, value: e.target.value } : r) }))} placeholder="Valeur" style={inputStyle} aria-label="Valeur du header personnalisé" />
                            <button type="button" onClick={() => setNewSource(s => ({ ...s, api_custom_headers: s.api_custom_headers.filter((_, i) => i !== idx) }))} className="text-[11px] px-2 rounded-lg border shrink-0 cursor-pointer" style={{ borderColor: 'var(--va-border-strong)', color: 'var(--va-text-secondary)' }} aria-label="Supprimer ce header">
                              ×
                            </button>
                          </div>
                        ))}
                        <button type="button" onClick={() => setNewSource(s => ({ ...s, api_custom_headers: [...s.api_custom_headers, { name: '', value: '' }] }))} className="text-[11px] px-2 py-1 rounded-lg border self-start cursor-pointer" style={{ borderColor: 'var(--va-border-strong)', color: 'var(--va-text-secondary)' }}>
                          + Header personnalisé
                        </button>
                      </>
                    )}
                    {newSource.source_type === 'DOCUMENT' && (
                      <input value={newSource.document_note} onChange={e => setNewSource({ ...newSource, document_note: e.target.value })} placeholder="Référence document / instructions" style={inputStyle} />
                    )}
                    <button
                      type="button"
                      onClick={() => setShowAdvancedSource(v => !v)}
                      className="text-[10px] px-2 py-1 rounded-lg transition hover:opacity-80 self-start"
                      style={{ background: 'var(--va-border)', color: 'var(--va-text-secondary)', border: '1px solid var(--va-border-strong)' }}>
                      {showAdvancedSource ? 'Masquer les paramètres avancés' : 'Paramètres avancés (administrateur)'}
                    </button>
                    {showAdvancedSource && newSource.source_type === 'WEB' && (
                      <select value={newSource.rendering_mode} onChange={e => setNewSource({ ...newSource, rendering_mode: e.target.value })} style={inputStyle}>
                        <option value="AUTO">Rendu automatique (HTTP puis navigateur si nécessaire)</option>
                        <option value="HTTP_ONLY">HTTP uniquement</option>
                        <option value="BROWSER">Navigateur forcé</option>
                      </select>
                    )}
                    {showAdvancedSource && newSource.source_type === 'API' && (
                      <>
                        <select value={newSource.api_pagination_mode} onChange={e => setNewSource({ ...newSource, api_pagination_mode: e.target.value })} style={inputStyle}>
                          <option value="NONE">Pagination : aucune (un seul appel)</option>
                          <option value="PAGE">Pagination par page</option>
                          <option value="OFFSET">Pagination par décalage (offset)</option>
                          <option value="CURSOR">Pagination par curseur</option>
                        </select>
                        <input value={newSource.api_page_size} onChange={e => setNewSource({ ...newSource, api_page_size: e.target.value })} placeholder="Taille de page (optionnel)" inputMode="numeric" style={inputStyle} />
                        <input value={newSource.api_max_pages} onChange={e => setNewSource({ ...newSource, api_max_pages: e.target.value })} placeholder="Pages maximum (optionnel)" inputMode="numeric" style={inputStyle} />
                        <label className="flex items-center gap-2 text-xs" style={{ color: 'var(--va-text-secondary)' }}>
                          <input type="checkbox" checked={newSource.api_resume} onChange={e => setNewSource({ ...newSource, api_resume: e.target.checked })} />
                          Reprendre depuis la dernière page/curseur collecté
                        </label>
                      </>
                    )}
                    <div>
                      <label className="block text-xs font-semibold uppercase tracking-wider mb-1.5" style={{ color: 'var(--va-text-secondary)' }}>Fréquence</label>
                      <select value={newSource.frequency} onChange={e => setNewSource({ ...newSource, frequency: e.target.value })} style={inputStyle}>
                        <option value="ON_DEMAND">À la demande</option>
                        <option value="DAILY">Quotidienne</option>
                        <option value="WEEKLY">Hebdomadaire</option>
                        <option value="MONTHLY">Mensuelle</option>
                      </select>
                    </div>
                  </div>

                  {/* Suggestions */}
                  <div className="mb-3">
                    <p className="text-[10px] font-semibold mb-2" style={{ color: 'var(--va-text-muted)' }}>
                      Suggestions (cliquez pour remplir) :
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {SUGGESTED_RSS.map((s) => (
                        <button
                          key={s.url}
                          onClick={() => setNewSource({ ...newSource, source_label: s.label, source_url: s.url })}
                          className="text-[10px] px-2 py-1 rounded-lg transition hover:opacity-80"
                          style={{ background: 'var(--va-border)', color: 'var(--va-text-secondary)', border: '1px solid var(--va-border-strong)' }}>
                          {s.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {addSourceMsg && (
                    <p className="text-xs mb-2"
                      style={{ color: addSourceMsg.includes('succes') ? 'var(--va-success)' : 'var(--va-danger)' }}>
                      {addSourceMsg}
                    </p>
                  )}

                  <div className="flex gap-2">
                    <button
                      onClick={handleAddSource}
                      disabled={addingSource}
                      className="flex-1 py-2 rounded-lg text-xs font-bold text-white transition"
                      style={{ background: 'var(--gradient-soft)', opacity: addingSource ? 0.5 : 1 }}>
                      {addingSource ? 'Ajout...' : 'Ajouter la source'}
                    </button>
                    <button
                      onClick={() => { setShowAddSource(false); setAddSourceMsg(''); }}
                      className="px-4 py-2 rounded-lg text-xs font-medium transition"
                      style={{ border: '1px solid var(--va-border)', color: 'var(--va-text-secondary)' }}>
                      Annuler
                    </button>
                  </div>
                </div>
              )}

              {/* Message succes */}
              {!showAddSource && addSourceMsg.includes('succes') && (
                <div className="px-4 py-2" style={{ background: 'rgba(16,185,129,0.08)', borderBottom: '1px solid var(--va-border)' }}>
                  <p className="text-xs" style={{ color: 'var(--va-success)' }}>{addSourceMsg}</p>
                </div>
              )}

              {/* Liste sources */}
              <div className="p-4 space-y-2">
                {(!plan.sources || plan.sources.length === 0) ? (
                  <div className="py-8 text-center">
                    <p className="text-xs mb-3" style={{ color: 'var(--va-text-muted)' }}>Aucune source configuree</p>
                    <button
                      onClick={() => setShowAddSource(true)}
                      className="text-xs font-bold px-4 py-2 rounded-lg text-white"
                      style={{ background: 'var(--gradient-soft)' }}>
                      Ajouter une source
                    </button>
                  </div>
                ) : (
                  plan.sources.map((src: any) => {
                    const srcStyle = SOURCE_TYPE_COLORS[src.source_type?.toUpperCase()] || SOURCE_TYPE_COLORS.RSS;
                    const isEditingThis = editingSourceId === src.id;
                    return (
                      <div key={src.id}
                        className="px-3 py-2.5 rounded-xl space-y-2"
                        style={{ background: 'var(--va-canvas)', border: '1px solid var(--va-border)' }}>
                        {isEditingThis ? (
                          <div className="space-y-2">
                            <input
                              value={sourceEditForm.source_label}
                              onChange={e => setSourceEditForm({ ...sourceEditForm, source_label: e.target.value })}
                              placeholder="Libellé"
                              style={inputStyle}
                            />
                            {src.source_type?.toUpperCase() !== 'DOCUMENT' && (
                              <input
                                value={sourceEditForm.source_url}
                                onChange={e => setSourceEditForm({ ...sourceEditForm, source_url: e.target.value })}
                                placeholder="URL"
                                style={inputStyle}
                              />
                            )}
                            {src.source_type?.toUpperCase() === 'API' && (
                              <div
                                className="rounded-lg p-3 space-y-2"
                                style={{ background: 'var(--va-surface)', border: '1px solid var(--va-border)' }}
                              >
                                <p className="text-xs font-semibold" style={{ color: 'var(--va-text)' }}>
                                  Authentification API
                                </p>
                                <p className="text-[11px]" style={{ color: 'var(--va-text-secondary)' }}>
                                  Secret API actuel :{' '}
                                  <span className="font-semibold" style={{ color: 'var(--va-text)' }}>
                                    {src.metadata?.has_api_key ? '•••••••• — Secret configuré' : 'Non configuré'}
                                  </span>
                                </p>
                                <p className="text-[11px]" style={{ color: 'var(--va-text-muted)' }}>
                                  Le secret existant est masqué et n’est jamais récupéré depuis le serveur.
                                </p>
                                {secretReplaceForId === src.id ? (
                                  <div className="space-y-2">
                                    <div className="flex gap-2">
                                      <input
                                        type={showNewSecret ? 'text' : 'password'}
                                        value={newSecretValue}
                                        onChange={e => setNewSecretValue(e.target.value)}
                                        placeholder="Nouveau secret API"
                                        aria-label="Nouveau secret API"
                                        autoComplete="off"
                                        style={{ ...inputStyle, flex: 1 }}
                                      />
                                      <button
                                        type="button"
                                        onClick={() => setShowNewSecret(v => !v)}
                                        aria-label={showNewSecret ? 'Masquer le nouveau secret' : 'Afficher le nouveau secret'}
                                        className="text-[11px] px-2 rounded-lg border cursor-pointer shrink-0"
                                        style={{ borderColor: 'var(--va-border)', color: 'var(--va-text-secondary)' }}
                                      >
                                        {showNewSecret ? 'Masquer' : 'Afficher'}
                                      </button>
                                    </div>
                                    <input
                                      type={showNewSecret ? 'text' : 'password'}
                                      value={confirmSecretValue}
                                      onChange={e => setConfirmSecretValue(e.target.value)}
                                      placeholder="Confirmer le nouveau secret"
                                      aria-label="Confirmer le nouveau secret API"
                                      autoComplete="off"
                                      style={inputStyle}
                                    />
                                    {newSecretValue && confirmSecretValue && newSecretValue !== confirmSecretValue && (
                                      <p className="text-[11px]" style={{ color: 'var(--va-danger)' }}>
                                        Les deux secrets ne correspondent pas.
                                      </p>
                                    )}
                                    <div className="flex flex-wrap gap-2">
                                      <button
                                        type="button"
                                        disabled={
                                          replaceSecretMutation.isPending ||
                                          !newSecretValue.trim() ||
                                          newSecretValue !== confirmSecretValue
                                        }
                                        onClick={() => replaceSecretMutation.mutate({ sourceId: src.id, newSecret: newSecretValue.trim() })}
                                        className="text-xs font-semibold px-3 py-1.5 rounded-lg cursor-pointer disabled:opacity-50"
                                        style={{ background: '#A577FF', color: 'white' }}
                                      >
                                        Enregistrer le nouveau secret
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setSecretReplaceForId(null);
                                          setNewSecretValue('');
                                          setConfirmSecretValue('');
                                          setShowNewSecret(false);
                                        }}
                                        className="text-xs px-2.5 py-1.5 rounded-lg border cursor-pointer"
                                        style={{ borderColor: 'var(--va-border)', color: 'var(--va-text-secondary)' }}
                                      >
                                        Annuler
                                      </button>
                                    </div>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSecretReplaceForId(src.id);
                                      setNewSecretValue('');
                                      setConfirmSecretValue('');
                                      setShowNewSecret(false);
                                    }}
                                    className="text-[11px] font-semibold px-2.5 py-1.5 rounded-lg border cursor-pointer"
                                    style={{ borderColor: 'var(--va-border)', color: 'var(--va-text-secondary)' }}
                                  >
                                    Remplacer le secret
                                  </button>
                                )}
                              </div>
                            )}
                            <div className="flex flex-wrap items-center gap-2">
                              <select
                                value={sourceEditForm.frequency}
                                onChange={e => setSourceEditForm({ ...sourceEditForm, frequency: e.target.value })}
                                style={{ ...inputStyle, width: 'auto' }}
                              >
                                <option value="ON_DEMAND">À la demande</option>
                                <option value="DAILY">Quotidienne</option>
                                <option value="WEEKLY">Hebdomadaire</option>
                                <option value="MONTHLY">Mensuelle</option>
                              </select>
                              <button
                                type="button"
                                disabled={updateSourceMutation.isPending || !sourceEditForm.source_label.trim()}
                                onClick={() => updateSourceMutation.mutate({
                                  sourceId: src.id,
                                  data: {
                                    source_label: sourceEditForm.source_label.trim(),
                                    ...(src.source_type?.toUpperCase() !== 'DOCUMENT' ? { source_url: sourceEditForm.source_url.trim() } : {}),
                                    frequency: sourceEditForm.frequency,
                                  },
                                })}
                                className="text-xs font-semibold px-3 py-1.5 rounded-lg cursor-pointer disabled:opacity-50"
                                style={{ background: '#A577FF', color: 'white' }}
                              >
                                Enregistrer
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingSourceId(null)}
                                className="text-xs px-2.5 py-1.5 rounded-lg border cursor-pointer"
                                style={{ borderColor: 'var(--va-border)', color: 'var(--va-text-secondary)' }}
                              >
                                Annuler
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="flex items-center gap-3">
                            <span className="text-xs font-bold px-2 py-0.5 rounded-md shrink-0"
                              style={{ background: srcStyle.bg, color: srcStyle.color, border: `1px solid ${srcStyle.border}` }}>
                              {src.source_type}
                            </span>
                            <div className="flex-1 min-w-0">
                              <p className="text-xs font-semibold text-white truncate">
                                {src.source_label}
                                {(() => {
                                  const badge = syncBadge(syncStateOf(src));
                                  return badge ? (
                                    <span className="ml-2 text-[10px] font-bold px-1.5 py-0.5 rounded-full align-middle"
                                      style={{ background: badge.bg, color: badge.color, border: `1px solid ${badge.border}` }}>
                                      {badge.label}
                                    </span>
                                  ) : null;
                                })()}
                              </p>
                              <p className="text-[10px] truncate" style={{ color: 'var(--va-text-secondary)' }} title={src.source_url || undefined}>{displaySourceUrl(src.source_url) || src.frequency}</p>
                              {(() => {
                                const detail = syncDetailText(syncStateOf(src));
                                const st = syncStateOf(src);
                                return detail ? (
                                  <p className="text-[10px] truncate mt-0.5"
                                    style={{ color: st?.last_outcome === 'FAILED' ? 'var(--va-danger)' : 'var(--va-text-muted)' }}
                                    title={st?.last_error || undefined}>
                                    {detail}
                                  </p>
                                ) : null;
                              })()}
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingSourceId(src.id);
                                setSourceEditForm({
                                  source_label: src.source_label ?? '',
                                  source_url: src.source_url ?? '',
                                  frequency: src.frequency ?? 'DAILY',
                                });
                              }}
                              className="text-[11px] font-medium px-2 py-1 rounded-lg border shrink-0 cursor-pointer hover:text-white"
                              style={{ borderColor: 'var(--va-border)', color: 'var(--va-text-secondary)' }}>
                              Modifier
                            </button>
                            <button
                              onClick={() => removeSourceMutation.mutate(src.id)}
                              title="Supprimer la source"
                              className="p-1 rounded-lg shrink-0 transition hover:bg-red-500/10 cursor-pointer"
                              style={{ color: 'var(--va-text-secondary)' }}>
                              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12"/>
                              </svg>
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            <div className="lg:col-span-2">
              <N8nIntegrationPanel planId={planId ?? ''} sources={plan.sources ?? []} />
            </div>

            {/* Mots-cles — avec ajout inline */}
            <div style={cardStyle} className="overflow-hidden">
              <div className="px-5 py-4 flex items-center justify-between"
                style={{ borderBottom: '1px solid var(--va-border)' }}>
                <h2 className="text-sm font-bold text-white">Mots-cles</h2>
                <span className="text-xs px-2 py-0.5 rounded-full"
                  style={{ background: 'rgba(165,119,255,0.1)', color: 'var(--va-text-secondary)' }}>
                  {plan.keywords?.length || 0}
                </span>
              </div>
              <div className="p-4">
                {/* Ajout mot-cle */}
                <div className="flex gap-2 mb-4">
                  <input
                    value={newKeyword}
                    onChange={e => setNewKeyword(e.target.value)}
                    onKeyDown={e => e.key === 'Enter' && handleAddKeyword()}
                    placeholder="Nouveau mot-cle..."
                    style={{ ...inputStyle, flex: 1 }}
                  />
                  <select
                    value={newKeywordType}
                    onChange={e => setNewKeywordType(e.target.value as any)}
                    style={{ ...inputStyle, width: 'auto' }}>
                    <option value="PRINCIPAL">Inclure</option>
                    <option value="EXCLUDE">Exclure</option>
                  </select>
                  <button
                    onClick={handleAddKeyword}
                    disabled={addingKeyword || !newKeyword.trim()}
                    className="px-3 py-1.5 rounded-lg text-xs font-bold text-white transition"
                    style={{
                      background: !newKeyword.trim() ? 'var(--va-border)' : 'var(--gradient-soft)',
                      opacity: addingKeyword ? 0.5 : 1,
                    }}>
                    +
                  </button>
                </div>

                {/* Inclus */}
                <div className="mb-4">
                  <p className="text-xs font-semibold mb-2" style={{ color: 'var(--va-success)' }}>Inclus</p>
                  <div className="flex flex-wrap gap-1.5 min-h-8">
                    {plan.keywords
                      ?.filter((k: any) => k.keyword_type === 'INCLUDE' || k.keyword_type === 'PRINCIPAL')
                      .map((kw: any) => (
                        <span key={kw.id}
                          className="flex items-center gap-1 text-xs px-2.5 py-1 rounded-lg"
                          style={{ background: 'rgba(16,185,129,0.15)', color: 'var(--va-success)', border: '1px solid rgba(16,185,129,0.2)' }}>
                          {kw.keyword}
                          <button onClick={() => removeKeywordMutation.mutate(kw.id)}
                            className="ml-0.5 hover:text-red-400 transition">
                            x
                          </button>
                        </span>
                      ))}
                    {!plan.keywords?.some((k: any) => k.keyword_type === 'INCLUDE' || k.keyword_type === 'PRINCIPAL') && (
                      <span className="text-xs" style={{ color: 'var(--va-text-muted)' }}>Aucun</span>
                    )}
                  </div>
                </div>

                {/* Exclus */}
                <div>
                  <p className="text-xs font-semibold mb-2" style={{ color: 'var(--va-danger)' }}>Exclus</p>
                  <div className="flex flex-wrap gap-1.5 min-h-8">
                    {plan.keywords
                      ?.filter((k: any) => k.keyword_type === 'EXCLUDE')
                      .map((kw: any) => (
                        <span key={kw.id}
                          className="flex items-center gap-1 text-xs px-2.5 py-1 rounded-lg"
                          style={{ background: 'rgba(239,68,68,0.15)', color: 'var(--va-danger)', border: '1px solid rgba(239,68,68,0.2)' }}>
                          {kw.keyword}
                          <button onClick={() => removeKeywordMutation.mutate(kw.id)}
                            className="ml-0.5 hover:text-red-400 transition">
                            x
                          </button>
                        </span>
                      ))}
                    {!plan.keywords?.some((k: any) => k.keyword_type === 'EXCLUDE') && (
                      <span className="text-xs" style={{ color: 'var(--va-text-muted)' }}>Aucun</span>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* Temporalite */}
            <div style={cardStyle} className="overflow-hidden">
              <div className="px-5 py-4" style={{ borderBottom: '1px solid var(--va-border)' }}>
                <h2 className="text-sm font-bold text-white">Temporalite</h2>
              </div>
              <div className="p-4 space-y-3">
                {[
                  { label: 'Debut de collecte', value: formatDate(plan.collection_start_date) },
                  { label: 'Fin de collecte',   value: formatDate(plan.collection_end_date)   },
                  { label: 'Frequence',          value: plan.frequency                         },
                  { label: 'Dernier run',        value: formatDate(plan.last_run_at)           },
                  { label: 'Prochain run',       value: formatDate(plan.next_run_at)           },
                ].map((item, i) => (
                  <div key={i} className="flex items-center justify-between py-2"
                    style={{ borderBottom: i < 4 ? '1px solid var(--va-border)' : 'none' }}>
                    <p className="text-xs font-medium" style={{ color: 'var(--va-text-muted)' }}>{item.label}</p>
                    <p className="text-xs font-semibold text-white">{item.value}</p>
                  </div>
                ))}
              </div>
            </div>

            {/* Dernier job */}
            <div style={cardStyle} className="overflow-hidden">
              <div className="px-5 py-4" style={{ borderBottom: '1px solid var(--va-border)' }}>
                <h2 className="text-sm font-bold text-white">Dernier job</h2>
              </div>
              <div className="p-4">
                {jobs.length === 0 ? (
                  <div className="py-8 text-center">
                    <p className="text-xs mb-4" style={{ color: 'var(--va-text-muted)' }}>Aucun job execute</p>
                    <button onClick={handleRun} disabled={running}
                      className="px-4 py-2 rounded-xl text-xs font-bold text-white"
                      style={{ background: 'var(--gradient-soft)' }}>
                      Lancer le premier run
                    </button>
                  </div>
                ) : (() => {
                  const lastJob = jobs[0];
                  const s = JOB_STATUS_STYLE[lastJob.status] || JOB_STATUS_STYLE.PENDING;
                  return (
                    <div>
                      <div className="flex items-center justify-between mb-4">
                        <span className="text-xs font-bold px-3 py-1.5 rounded-full"
                          style={{ background: s.bg, color: s.color, border: `1px solid ${s.border}` }}>
                          {s.label}
                        </span>
                        <span className="text-xs" style={{ color: 'var(--va-text-muted)' }}>
                          {formatDate(lastJob.created_at)}
                        </span>
                      </div>
                      <div className="space-y-2">
                        {[
                          { label: 'Demarre', value: formatDate(lastJob.started_at)  },
                          { label: 'Termine', value: formatDate(lastJob.finished_at) },
                          { label: 'Duree',   value: formatDuration(lastJob.started_at, lastJob.finished_at) },
                          { label: 'Trigger', value: lastJob.trigger_type            },
                        ].map((item, i) => (
                          <div key={i} className="flex justify-between py-1.5"
                            style={{ borderBottom: '1px solid var(--va-border)' }}>
                            <span className="text-xs" style={{ color: 'var(--va-text-muted)' }}>{item.label}</span>
                            <span className="text-xs font-semibold text-white">{item.value}</span>
                          </div>
                        ))}
                      </div>
                      {lastJob.logs && typeof lastJob.logs === 'object' && (
                        <div className="mt-3 p-3 rounded-xl" style={{ background: 'var(--va-surface-sunken)' }}>
                          <p className="text-[10px] font-semibold mb-1.5" style={{ color: 'var(--va-text-muted)' }}>RESUME</p>
                          <div className="flex gap-4">
                            {(lastJob.logs as any).collected !== undefined && (
                              <div className="text-center">
                                <p className="text-lg font-bold" style={{ color: 'var(--va-success)' }}>
                                  {(lastJob.logs as any).collected}
                                </p>
                                <p className="text-[10px]" style={{ color: 'var(--va-text-muted)' }}>Collectes</p>
                              </div>
                            )}
                            {(lastJob.logs as any).duplicates !== undefined && (
                              <div className="text-center">
                                <p className="text-lg font-bold" style={{ color: 'var(--va-warning)' }}>
                                  {(lastJob.logs as any).duplicates}
                                </p>
                                <p className="text-[10px]" style={{ color: 'var(--va-text-muted)' }}>Doublons</p>
                              </div>
                            )}
                            {(lastJob.logs as any).error && (
                              <p className="text-xs" style={{ color: 'var(--va-danger)' }}>
                                {(lastJob.logs as any).error}
                              </p>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>
            </div>
          </div>
        )}

        {/* TAB: JOBS */}
        {activeTab === 'jobs' && (
          <div key="jobs" style={cardStyle} className="va-tab-panel overflow-hidden">
            <div className="px-5 py-4 flex items-center justify-between"
              style={{ borderBottom: '1px solid var(--va-border)' }}>
              <h2 className="text-sm font-bold text-white">Historique des jobs</h2>
              <button onClick={() => refetchJobs()}
                className="text-xs px-3 py-1.5 rounded-lg transition"
                style={{ background: 'rgba(165,119,255,0.1)', color: 'var(--va-text-secondary)', border: '1px solid rgba(165,119,255,0.2)' }}>
                Actualiser
              </button>
            </div>
            {jobs.length === 0 ? (
              <div className="py-16 text-center">
                <p className="text-sm font-medium" style={{ color: 'var(--va-text-secondary)' }}>Aucun job execute</p>
                <p className="text-xs mt-1" style={{ color: 'var(--va-text-muted)' }}>
                  Lancez une collecte pour voir les jobs ici
                </p>
              </div>
            ) : (
              <div>
                {jobs.map((job) => {
                  const s = JOB_STATUS_STYLE[job.status] || JOB_STATUS_STYLE.PENDING;
                  const logs = job.logs as any;
                  return (
                    <div key={job.id} className="px-5 py-4"
                      style={{ borderBottom: '1px solid var(--va-border)' }}>
                      <div className="flex items-start justify-between gap-4">
                        <div className="flex items-center gap-3">
                          <span className="text-xs font-bold px-2.5 py-1 rounded-full"
                            style={{ background: s.bg, color: s.color, border: `1px solid ${s.border}` }}>
                            {s.label}
                          </span>
                          <div>
                            <p className="text-xs font-mono" style={{ color: 'var(--va-text-muted)' }}>
                              #{job.id.slice(0, 8)}...
                            </p>
                            <p className="text-[10px] mt-0.5" style={{ color: 'var(--va-text-muted)' }}>
                              {job.trigger_type} · {formatDate(job.created_at)}
                            </p>
                          </div>
                        </div>
                        <div className="text-right">
                          <p className="text-xs font-semibold text-white">
                            Duree : {formatDuration(job.started_at, job.finished_at)}
                          </p>
                          {logs?.collected !== undefined && (
                            <p className="text-xs mt-0.5" style={{ color: 'var(--va-success)' }}>
                              {logs.collected} collecte(s), {logs.duplicates || 0} doublon(s), {logs.failed || 0} échec(s)
                            </p>
                          )}
                          {logs?.retry_of_job_id && (
                            <p className="text-[10px] mt-0.5" style={{ color: 'var(--va-warning)' }}>
                              Relance du job #{String(logs.retry_of_job_id).slice(0, 8)} · {logs.retry_scope === 'FULL_PLAN' ? 'plan complet' : logs.retry_scope === 'TARGETED' ? 'ciblée' : 'périmètre non enregistré'}
                            </p>
                          )}
                          {logs?.error && (
                            <p className="text-xs mt-0.5" style={{ color: 'var(--va-danger)' }}>
                              {logs.error}
                            </p>
                          )}
                          {isRetryableJob(job) && (
                            <button
                              type="button"
                              onClick={() => handleRetryJob(job.id)}
                              disabled={running}
                              className="mt-1.5 text-xs px-3 py-1.5 rounded-lg transition disabled:opacity-50"
                              style={{ background: 'rgba(245,158,11,0.1)', color: 'var(--va-warning)', border: '1px solid rgba(245,158,11,0.3)' }}
                              title="Relance les sources en échec; si le détail manque, le résultat signalera une relance complète. Les demandes répétées réutilisent le même job."
                            >
                              {running ? 'Relance…' : 'Relancer les échecs'}
                            </button>
                          )}
                        </div>
                      </div>
                      {logs?.sources && Array.isArray(logs.sources) && logs.sources.length > 0 && (
                        <div className="mt-3 space-y-1.5">
                          {logs.sources.map((src: any, i: number) => {
                            const st = src.sync_state as SyncStateView | undefined;
                            const badge = syncBadge(st ?? null);
                            const statusLabel =
                              src.status === 'NOT_MODIFIED' ? 'Inchangé (304)'
                              : src.status === 'FAILED' ? 'Échec'
                              : src.status === 'DONE' ? 'OK'
                              : src.status === 'SKIPPED' ? 'Ignorée'
                              : null;
                            return (
                              <div key={i} className="text-[11px] px-2.5 py-1.5 rounded-md"
                                style={{ background: 'var(--va-surface-sunken)', color: 'var(--va-text-secondary)', border: '1px solid var(--va-border)' }}>
                                <span className="font-medium text-white">{src.source}</span>
                                {' · '}{src.items ?? 0} items
                                {src.fetched !== undefined && src.fetched !== src.items ? ` (${src.fetched} récupérés)` : ''}
                                {src.duplicates ? ` · ${src.duplicates} doublon(s)` : ''}
                                {src.updated ? ` · ${src.updated} modifié(s)` : ''}
                                {statusLabel ? ` · ${statusLabel}` : ''}
                                {badge && src.status !== 'FAILED' ? (
                                  <span className="ml-2 text-[10px] font-bold px-1.5 py-0.5 rounded-full"
                                    style={{ background: badge.bg, color: badge.color, border: `1px solid ${badge.border}` }}>
                                    {badge.label}
                                  </span>
                                ) : null}
                                {src.error ? (
                                  <span className="block mt-0.5" style={{ color: 'var(--va-danger)' }}>{src.error}</span>
                                ) : null}
                                {src.last_success_at ? (
                                  <span className="block mt-0.5" style={{ color: 'var(--va-text-muted)' }}>
                                    Dernier succès : {formatDate(src.last_success_at)}
                                  </span>
                                ) : null}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* TAB: RAW DATA */}
        {activeTab === 'rawdata' && (
          <div key="rawdata" style={cardStyle} className="va-tab-panel overflow-hidden">
            <div className="px-5 py-4 flex items-center justify-between"
              style={{ borderBottom: '1px solid var(--va-border)' }}>
              <div>
                <h2 className="text-sm font-bold text-white">Donnees brutes collectees</h2>
                <p className="text-xs mt-0.5" style={{ color: 'var(--va-text-muted)' }}>
                  {rawData?.total || 0} item(s) au total
                </p>
              </div>
              <button onClick={() => refetchRaw()}
                className="text-xs px-3 py-1.5 rounded-lg transition"
                style={{ background: 'rgba(165,119,255,0.1)', color: 'var(--va-text-secondary)', border: '1px solid rgba(165,119,255,0.2)' }}>
                Actualiser
              </button>
            </div>

            {rawItems.length === 0 ? (
              <div className="py-16 text-center">
                <p className="text-sm font-medium" style={{ color: 'var(--va-text-secondary)' }}>Aucune donnee collectee</p>
                <p className="text-xs mt-1 mb-6" style={{ color: 'var(--va-text-muted)' }}>
                  Ajoutez une source puis lancez la collecte
                </p>
                <button onClick={() => { setActiveTab('overview'); setShowAddSource(true); }}
                  className="px-5 py-2 rounded-xl text-sm font-bold text-white"
                  style={{ background: 'var(--gradient-soft)' }}>
                  Ajouter une source
                </button>
              </div>
            ) : (
              <>
                <div>
                  {rawItems.map((item) => {
                    const style = SOURCE_TYPE_COLORS[item.source_type?.toUpperCase()] || SOURCE_TYPE_COLORS.RSS;
                    return (
                      <div key={item.id} className="px-5 py-4 hover:bg-violet-500/10 transition"
                        style={{ borderBottom: '1px solid var(--va-border)' }}>
                        <div className="flex items-start gap-3">
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-md shrink-0 mt-0.5"
                            style={{ background: style.bg, color: style.color, border: `1px solid ${style.border}` }}>
                            {item.source_type}
                          </span>
                          <div className="flex-1 min-w-0">
                            <p className="text-sm font-semibold text-white leading-snug mb-1 line-clamp-2">
                              {item.title || 'Sans titre'}
                            </p>
                            {item.article_url && (
                              <a href={item.article_url} target="_blank" rel="noopener noreferrer"
                                className="text-xs truncate block hover:underline"
                                style={{ color: 'var(--va-text-secondary)' }}>
                                {item.article_url}
                              </a>
                            )}
                            {(item.file_name || item.file_path) && (
                              <p className="text-xs truncate" style={{ color: 'var(--va-text-muted)' }}>
                                {item.file_name || item.file_path?.split('/').pop()}
                              </p>
                            )}
                            <div className="flex items-center gap-3 mt-1.5">
                              <span className="text-[10px]" style={{ color: 'var(--va-text-muted)' }}>
                                Source : {item.source_name || '—'}
                              </span>
                              <span className="text-[10px]" style={{ color: 'var(--va-text-muted)' }}>
                                Collecte : {formatDate(item.fetched_at)}
                              </span>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {rawData && rawData.totalPages > 1 && (
                  <div className="px-5 py-4 flex items-center justify-between"
                    style={{ borderTop: '1px solid var(--va-border)' }}>
                    <button
                      onClick={() => setRawPage(p => Math.max(1, p - 1))}
                      disabled={rawPage === 1}
                      className="text-xs px-3 py-1.5 rounded-lg transition"
                      style={{
                        background: rawPage === 1 ? 'var(--va-border)' : 'rgba(165,119,255,0.1)',
                        color: rawPage === 1 ? 'var(--va-text-muted)' : 'var(--va-text-secondary)',
                        border: '1px solid var(--va-border)',
                      }}>
                      Precedent
                    </button>
                    <span className="text-xs" style={{ color: 'var(--va-text-muted)' }}>
                      Page {rawData.page} / {rawData.totalPages}
                    </span>
                    <button
                      onClick={() => setRawPage(p => Math.min(rawData.totalPages, p + 1))}
                      disabled={rawPage === rawData.totalPages}
                      className="text-xs px-3 py-1.5 rounded-lg transition"
                      style={{
                        background: rawPage === rawData.totalPages ? 'var(--va-border)' : 'rgba(165,119,255,0.1)',
                        color: rawPage === rawData.totalPages ? 'var(--va-text-muted)' : 'var(--va-text-secondary)',
                        border: '1px solid var(--va-border)',
                      }}>
                      Suivant
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* TAB: UPLOAD PDF */}
        {activeTab === 'upload' && (
          <div key="upload" className="va-tab-panel space-y-6">
            <div style={cardStyle} className="overflow-hidden">
              <div className="px-5 py-4" style={{ borderBottom: '1px solid var(--va-border)' }}>
                <h2 className="text-sm font-bold text-white">Importer un document</h2>
                <p className="text-xs mt-1" style={{ color: 'var(--va-text-muted)' }}>
                  PDF, DOCX, XLSX, PPTX, HTML ou TXT. Le fichier sera ajoute aux donnees brutes du plan, avec le texte extrait (OCR automatique pour les PDF scannes).
                </p>
              </div>
              <div className="p-6">
                <div
                  className="rounded-2xl p-8 text-center transition"
                  style={{ border: '2px dashed var(--va-border)', background: 'var(--va-surface-sunken)' }}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    const file = e.dataTransfer.files[0];
                    const name = (file?.name || '').toLowerCase();
                    if (file && /\.(pdf|docx|xlsx|pptx|html|htm|txt|md|csv)$/.test(name)) {
                      setUploadFile(file);
                      setUploadMsg('');
                    } else {
                      setUploadMsg('Formats acceptes : PDF, DOCX, XLSX, PPTX, HTML, TXT, MD, CSV');
                      setUploadMsgType('error');
                    }
                  }}>
                  <div className="w-16 h-16 rounded-2xl flex items-center justify-center mx-auto mb-4"
                    style={{ background: 'rgba(239,68,68,0.1)' }}>
                    <svg className="w-8 h-8" style={{ color: 'var(--va-danger)' }} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                        d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"/>
                    </svg>
                  </div>
                  {uploadFile ? (
                    <div>
                      <p className="text-sm font-semibold text-white mb-1">{uploadFile.name}</p>
                      <p className="text-xs" style={{ color: 'var(--va-text-muted)' }}>
                        {(uploadFile.size / 1024 / 1024).toFixed(2)} MB
                      </p>
                      <button onClick={() => setUploadFile(null)}
                        className="mt-2 text-xs" style={{ color: 'var(--va-danger)' }}>
                        Retirer
                      </button>
                    </div>
                  ) : (
                    <div>
                      <p className="text-sm font-semibold text-white mb-1">Glissez un document ici</p>
                      <p className="text-xs mb-4" style={{ color: 'var(--va-text-muted)' }}>ou</p>
                      <label className="cursor-pointer">
                        <input type="file" accept=".pdf,.docx,.xlsx,.pptx,.html,.htm,.txt,.md,.csv" className="hidden"
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (file) { setUploadFile(file); setUploadMsg(''); }
                          }}
                        />
                        <span className="inline-block text-sm font-bold px-5 py-2.5 rounded-xl text-white cursor-pointer"
                          style={{ background: 'var(--gradient-soft)' }}>
                          Parcourir...
                        </span>
                      </label>
                    </div>
                  )}
                </div>

                {uploadMsg && (
                  <p className="mt-3 text-xs text-center"
                    style={{ color: uploadMsgType === 'success' ? 'var(--va-success)' : uploadMsgType === 'warning' ? 'var(--va-warning)' : 'var(--va-danger)' }}>
                    {uploadMsg}
                  </p>
                )}

                <button onClick={handleUpload} disabled={!uploadFile || uploading}
                  className="w-full mt-4 py-2.5 rounded-xl text-sm font-bold transition"
                  style={{
                    background: !uploadFile || uploading ? 'var(--va-border)' : 'var(--gradient-soft)',
                    color: !uploadFile || uploading ? 'var(--va-text-muted)' : 'white',
                    cursor: !uploadFile || uploading ? 'not-allowed' : 'pointer',
                  }}>
                  {uploading ? 'Upload en cours...' : 'Importer le document'}
                </button>
              </div>
            </div>

            {/* Liste des documents importés */}
            <div style={cardStyle} className="overflow-hidden">
              <div className="px-5 py-4" style={{ borderBottom: '1px solid var(--va-border)' }}>
                <h2 className="text-sm font-bold text-white">Documents importes ({uploads.length})</h2>
              </div>
              {uploads.length === 0 ? (
                <div className="py-10 text-center">
                  <p className="text-xs" style={{ color: 'var(--va-text-muted)' }}>Aucun document importe pour ce plan</p>
                </div>
              ) : (
                <div>
                  {uploads.map((item) => (
                    <div key={item.id} className="px-5 py-3 flex items-center gap-3"
                      style={{ borderBottom: '1px solid var(--va-border)' }}>
                      <div className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
                        style={{ background: 'rgba(239,68,68,0.1)' }}>
                        <svg className="w-4 h-4" style={{ color: 'var(--va-danger)' }} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                            d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"/>
                        </svg>
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold text-white truncate">{item.title}</p>
                        <p className="text-xs" style={{ color: 'var(--va-text-muted)' }}>
                          Uploade le {formatDate(item.fetched_at)}
                        </p>
                      </div>
                      <span className="text-[10px] px-2 py-0.5 rounded-md font-bold"
                        style={{ background: 'rgba(251,191,36,0.1)', color: 'var(--va-warning)', border: '1px solid rgba(251,191,36,0.2)' }}>
                        UPLOAD
                      </span>
                      <button
                        type="button"
                        onClick={() => handleDeletePdf(item.id, item.title)}
                        disabled={deletingPdfId === item.id}
                        className="text-xs px-2.5 py-1 rounded-lg font-semibold shrink-0 transition"
                        style={{
                          color: 'var(--va-danger)',
                          border: '1px solid rgba(239,68,68,0.3)',
                          opacity: deletingPdfId === item.id ? 0.5 : 1,
                        }}>
                        {deletingPdfId === item.id ? 'Suppression...' : 'Supprimer'}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

      </div>
    </Layout>
  );
}
