import { useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import Layout from '../../components/layout/Layout';
import CraapDocumentPanel from '../../components/craap/CraapDocumentPanel';
import CorpusClassificationPanel from '../../components/processing/CorpusClassificationPanel';
import { processingService } from '../../services/api';
import { craapService, describeCraapError } from '../../services/craapService';

const LANG_FLAGS: Record<string, string> = {
  fr: '🇫🇷', en: '🇬🇧', ar: '🇹🇳',
  es: '🇪🇸', de: '🇩🇪', it: '🇮🇹',
  pt: '🇵🇹', ru: '🇷🇺',
};

const SOURCE_COLORS: Record<string, { bg: string; color: string; border: string }> = {
  RSS:    { bg: 'rgba(165,119,255,0.1)',  color: '#4B2E9E', border: 'rgba(165,119,255,0.2)' },
  WEB:    { bg: 'rgba(16,185,129,0.1)', color: '#047857', border: 'rgba(16,185,129,0.2)' },
  PDF:    { bg: 'rgba(239,68,68,0.1)',  color: '#B91C1C', border: 'rgba(239,68,68,0.2)'  },
  UPLOAD: { bg: 'rgba(251,191,36,0.1)', color: '#92400E', border: 'rgba(251,191,36,0.2)' },
};

export default function ProjectProcessedItemsPage() {
  const { id: projectId } = useParams<{ id: string }>();
  const queryClient = useQueryClient();

  const [page, setPage] = useState(1);
  const [langFilter, setLangFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [selectedItem, setSelectedItem] = useState<any | null>(null);
  const [notification, setNotification] = useState<{type:'success'|'error'; msg:string}|null>(null);
  const [classificationView, setClassificationView] = useState<'corpus' | 'dedup' | null>(null);
  const limit = 20;

  // Stats
  const { data: stats, isError: statsError, refetch: refetchStats } = useQuery({
    queryKey: ['processing-stats', projectId],
    queryFn: () => processingService.getStats(projectId!).then(r => r.data),
    enabled: !!projectId,
  });

  // Liste processed items
  const { data, isLoading, isError: itemsError, refetch: refetchItems } = useQuery({
    queryKey: ['processed-items', projectId, page, langFilter, typeFilter],
    queryFn: () =>
      processingService
        .getByProject(projectId!, page, limit, langFilter || undefined, typeFilter || undefined)
        .then(r => r.data),
    enabled: !!projectId,
  });

  // Premier consommateur CRAAP : évaluations du document ouvert (lecture seule).
  const {
    data: craapEvaluations,
    isLoading: craapLoading,
    error: craapError,
    refetch: refetchCraap,
  } = useQuery({
    queryKey: ['craap-document', projectId, selectedItem?.id],
    queryFn: () =>
      craapService.listDocumentEvaluations(projectId!, selectedItem!.id),
    enabled: !!projectId && !!selectedItem?.id,
  });

  // Mutation : déclencher une évaluation CRAAP déterministe pour le document ouvert.
  const evaluateCraapMutation = useMutation({
    mutationFn: (processedItemId: string) =>
      craapService.evaluateDocument(projectId!, processedItemId),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['craap-document', projectId, selectedItem?.id] });
      queryClient.invalidateQueries({ queryKey: ['craap-evaluations', projectId] });
      setNotification({
        type: 'success',
        msg: res.created
          ? 'Évaluation CRAAP créée.'
          : 'Aucune nouvelle évaluation nécessaire : les données sont inchangées ou déjà évaluées.',
      });
      setTimeout(() => setNotification(null), 5000);
    },
    onError: (err: unknown) => {
      setNotification({ type: 'error', msg: describeCraapError(err).message });
      setTimeout(() => setNotification(null), 6000);
    },
  });

  // Mutation : lancer le processing
  const processMutation = useMutation({
    mutationFn: () => processingService.processProject(projectId!),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['processed-items', projectId] });
      queryClient.invalidateQueries({ queryKey: ['processing-stats', projectId] });
      setNotification({type:'success', msg:`Processing terminé : ${res.data.processed} traités · ${res.data.skipped} ignorés · ${res.data.failed} erreurs`});
      setTimeout(() => setNotification(null), 5000);
    },
    onError: (err: any) => {
      setNotification({type:'error', msg:`Erreur : ${err?.response?.data?.message || err.message}`});
      setTimeout(() => setNotification(null), 5000);
    },
  });

  const items = data?.data || [];

  const formatDate = (d?: string) => {
    if (!d) return '—';
    return new Date(d).toLocaleDateString('fr-FR', {
      day: '2-digit', month: '2-digit', year: 'numeric',
      hour: '2-digit', minute: '2-digit',
    });
  };

  const cardStyle: React.CSSProperties = {
    background: '#FFFFFF',
    border: '1px solid #D6CBFA',
    borderRadius: '1rem',
    padding: '1.25rem',
  };

  return (
    <Layout>
      <div className="p-4 sm:p-8 max-w-6xl mx-auto">

        {/* Notification */}
        {notification && (
          <div className="mb-4 px-4 py-3 rounded-xl text-sm font-medium"
            style={notification.type === 'success'
              ? {background:'rgba(16,185,129,0.1)', color:'#047857', border:'1px solid rgba(16,185,129,0.2)'}
              : {background:'rgba(239,68,68,0.1)', color:'#B91C1C', border:'1px solid rgba(239,68,68,0.2)'}}>
            {notification.msg}
          </div>
        )}

        {/* Breadcrumb */}
        <div className="flex items-center gap-2 mb-6 text-xs" style={{ color: '#5F5880' }}>
          <Link to="/projects" className="hover:text-white transition">Projets</Link>
          <span>/</span>
          <Link to={`/projects/${projectId}`} className="hover:text-white transition">Projet</Link>
          <span>/</span>
          <span style={{ color: '#150A35' }}>Données nettoyées</span>
        </div>

        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 mb-8">
          <div>
            <h1 className="text-2xl font-bold text-white">Documents traités</h1>
            <p className="text-sm mt-1 max-w-2xl" style={{ color: '#5F5880' }}>
              Contenu nettoyé et préparé pour l’analyse. Les éléments ignorés ou en échec restent visibles dans les compteurs ci-dessous.
            </p>
          </div>
          <button
            onClick={() => processMutation.mutate()}
            disabled={processMutation.isPending}
            className="text-sm font-semibold px-5 py-2.5 rounded-xl transition"
            style={{
              background: processMutation.isPending
                ? '#D6CBFA'
                : 'var(--gradient-soft)',
              color: processMutation.isPending ? '#5F5880' : 'white',
              cursor: processMutation.isPending ? 'not-allowed' : 'pointer',
            }}>
            {processMutation.isPending ? 'Processing en cours...' : 'Lancer le processing'}
          </button>
        </div>

        {/* Compteurs issus des statuts persistés dans ProcessedItem */}
        {statsError && (
          <div role="alert" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-3 text-sm"
            style={{ background: 'rgba(239,68,68,0.1)', color: '#B91C1C', border: '1px solid rgba(239,68,68,0.25)' }}>
            <span>Impossible de charger les compteurs de traitement.</span>
            <button type="button" onClick={() => refetchStats()} className="underline">Réessayer</button>
          </div>
        )}
        {stats && (
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3 sm:gap-4 mb-3">
            {[
              { label: 'Documents collectés', value: stats.total_raw, color: '#4B2E9E', help: 'Nombre de RawItem du projet.' },
              { label: 'Traités avec succès', value: stats.done, color: '#047857', help: 'Statut ProcessedItem = DONE.' },
              { label: 'En attente', value: stats.pending, color: '#92400E', help: 'Documents bruts sans ProcessedItem.' },
              { label: 'En cours', value: stats.running, color: '#0E7490', help: 'Traitement actif (statut ProcessedItem = RUNNING).' },
              { label: 'Ignorés', value: stats.skipped, color: '#4B2E9E', help: 'Conservés, mais exclus du traitement exploitable.' },
              { label: 'En échec', value: stats.failed, color: '#B91C1C', help: 'État FAILED persisté; relançable selon les règles de reprise.' },
            ].map((s) => (
              <div key={s.label} title={s.help} style={cardStyle} className="!p-4">
                <p className="text-xs mb-1" style={{ color: '#5F5880' }}>{s.label}</p>
                <p className="text-2xl font-bold" style={{ color: s.color }}>{s.value}</p>
              </div>
            ))}
          </div>
        )}
        {stats && <p className="text-[11px] mb-8" style={{ color: '#5F5880' }}>
          Taux de complétion : {stats.completion_rate}% = {stats.done} document(s) DONE / {stats.total_raw} élément(s) brut(s). Les états ignoré et échec ne sont pas assimilés à des succès.
        </p>}

        <section className="mb-8 space-y-4" aria-label="Classification du corpus">
          <div className="flex flex-wrap gap-2" role="group" aria-label="Vues de classification">
            {([
              { key: 'corpus', label: 'Corpus qualifié & classification', hint: 'Afficher le corpus qualifié et ses classifications' },
              { key: 'dedup', label: 'Doublons & syndications', hint: 'Afficher les doublons et syndications détectés' },
            ] as const).map(({ key, label, hint }) => {
              const active = classificationView === key;
              return (
                <button
                  key={key}
                  type="button"
                  title={hint}
                  aria-pressed={active}
                  onClick={() => setClassificationView((current) => current === key ? null : key)}
                  className={`text-xs font-semibold px-3.5 py-2 rounded-lg border inline-flex items-center gap-2 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6D3FD9] focus-visible:ring-offset-2 ${
                    active
                      ? 'shadow-[0_4px_14px_rgba(109,63,217,0.24)]'
                      : 'hover:bg-[#F1ECFF] hover:border-[#B9AEE3]'
                  }`}
                  style={active
                    ? { background: '#6D3FD9', borderColor: '#5B30C4', color: '#FFFFFF' }
                    : { background: '#FFFFFF', borderColor: '#D6CBFA', color: '#4B2E9E' }}
                >
                  <span aria-hidden="true" className="inline-block w-1.5 h-1.5 rounded-full"
                    style={{ background: active ? '#FFFFFF' : '#A577FF' }} />
                  {label}
                </button>
              );
            })}
          </div>
          {classificationView && projectId && (
            <CorpusClassificationPanel projectId={projectId} mode={classificationView} />
          )}
        </section>

        {/* Langues détectées */}
        {stats?.by_language && stats.by_language.length > 0 && (
          <div style={{ ...cardStyle, marginBottom: '1.5rem' }}>
            <p className="text-xs font-bold uppercase tracking-widest mb-3" style={{ color: '#6E6794' }}>
              Langues détectées
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                onClick={() => { setLangFilter(''); setPage(1); }}
                className="text-xs px-3 py-1 rounded-lg transition"
                style={langFilter === ''
                  ? { background: 'var(--gradient-soft)', color: 'white' }
                  : { background: '#F1ECFF', color: '#5F5880', border: '1px solid #D6CBFA' }}>
                Toutes
              </button>
              {stats.by_language.map((l: any) => (
                <button
                  key={l.language}
                  onClick={() => { setLangFilter(l.language); setPage(1); }}
                  className="text-xs px-3 py-1 rounded-lg transition"
                  style={langFilter === l.language
                    ? { background: 'var(--gradient-soft)', color: 'white' }
                    : { background: '#F1ECFF', color: '#4B2E9E', border: '1px solid #D6CBFA' }}>
                  {LANG_FLAGS[l.language] || '🌐'} {l.language?.toUpperCase()} ({l.count})
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Filtres type source */}
        <div className="flex flex-wrap gap-2 mb-6">
          {['', 'RSS', 'WEB', 'PDF', 'UPLOAD'].map((type) => (
            <button
              key={type || 'ALL'}
              onClick={() => { setTypeFilter(type); setPage(1); }}
              className="text-xs font-semibold px-3 py-1.5 rounded-xl transition"
              style={typeFilter === type
                ? { background: 'var(--gradient-soft)', color: 'white' }
                : { background: '#FFFFFF', color: '#5F5880', border: '1px solid #D6CBFA' }}>
              {type === '' ? 'Tous' : type}
            </button>
          ))}
        </div>

        {/* Liste items */}
        <div style={{ background: '#FFFFFF', border: '1px solid #D6CBFA', borderRadius: '1rem' }}
          className="overflow-hidden">

          {isLoading ? (
            <div className="py-16 text-center text-sm" style={{ color: '#5F5880' }} role="status">Chargement des documents traités…</div>
          ) : itemsError ? (
            <div className="py-12 px-4 text-center" role="alert">
              <p className="text-sm font-semibold text-white">La liste n’a pas pu être chargée.</p>
              <button type="button" onClick={() => refetchItems()} className="mt-3 text-xs underline" style={{ color: '#4B2E9E' }}>Réessayer</button>
            </div>
          ) : items.length === 0 ? (
            <div className="py-16 text-center">
              <p className="text-4xl mb-3">🧹</p>
              <p className="text-sm font-medium" style={{ color: '#4B2E9E' }}>
                Aucun item traité
              </p>
              <p className="text-xs mt-1" style={{ color: '#6E6794' }}>
                Lancez le processing pour nettoyer vos données brutes
              </p>
            </div>
          ) : (
            <>
              {/* Header */}
              <div className="hidden sm:grid px-5 py-3 text-[10px] font-bold uppercase tracking-widest"
                style={{
                  gridTemplateColumns: '80px 1fr 60px 80px 100px',
                  color: '#6E6794',
                  borderBottom: '1px solid #D6CBFA',
                  background: '#F1ECFF',
                }}>
                <span>Type</span>
                <span>Titre / Extrait</span>
                <span>Langue</span>
                <span>Mots</span>
                <span>Traité le</span>
              </div>

              {items.map((item: any) => {
                const style = SOURCE_COLORS[item.source_type?.toUpperCase()] || SOURCE_COLORS.WEB;
                return (
                  <div
                    key={item.id}
                    onClick={() => setSelectedItem(item)}
                    className="grid grid-cols-1 sm:grid-cols-[80px_minmax(0,1fr)_60px_80px_100px] gap-2 sm:gap-0 px-4 sm:px-5 py-4 items-start hover:bg-violet-500/10 transition cursor-pointer"
                    style={{
                      borderBottom: '1px solid #D6CBFA',
                    }}>
                    <div className="hidden sm:block">
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-md"
                        style={{ background: style.bg, color: style.color, border: `1px solid ${style.border}` }}>
                        {item.source_type || '?'}
                      </span>
                    </div>
                    <div className="min-w-0 pr-4">
                      <div className="flex sm:hidden gap-2 mb-2">
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-md" style={{ background: style.bg, color: style.color, border: `1px solid ${style.border}` }}>{item.source_type || '?'}</span>
                        <span className="text-[10px] px-2 py-0.5 rounded-md" style={{ background: '#F1ECFF', color: '#4B2E9E' }}>{LANG_FLAGS[item.language] || '🌐'} {item.language?.toUpperCase() || 'Langue inconnue'}</span>
                      </div>
                      <p className="text-sm font-semibold text-white leading-snug mb-1 line-clamp-1">
                        {item.title || 'Sans titre'}
                      </p>
                      <p className="text-xs line-clamp-2" style={{ color: '#5F5880' }}>
                        {item.content_excerpt || 'Aucun extrait'}
                      </p>
                      <p className="sm:hidden text-[11px] mt-2" style={{ color: '#5F5880' }}>
                        {(item.word_count ?? 0).toLocaleString('fr-FR')} mots · Traité le {formatDate(item.processed_at)}
                      </p>
                    </div>
                    <div className="hidden sm:block text-lg text-center">
                      {LANG_FLAGS[item.language] || '🌐'}
                    </div>
                    <div className="hidden sm:block text-xs" style={{ color: '#4B2E9E' }}>
                      {item.word_count?.toLocaleString() || 0} mots
                    </div>
                    <div className="hidden sm:block text-xs" style={{ color: '#5F5880' }}>
                      {formatDate(item.processed_at)}
                    </div>
                  </div>
                );
              })}

              {/* Pagination */}
              {data && data.totalPages > 1 && (
                <div className="px-5 py-4 flex items-center justify-between"
                  style={{ borderTop: '1px solid #D6CBFA' }}>
                  <button onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1}
                    className="text-xs px-3 py-1.5 rounded-lg"
                    style={{ background: '#F1ECFF', color: page === 1 ? '#6E6794' : '#4B2E9E', border: '1px solid #D6CBFA' }}>
                    Précédent
                  </button>
                  <span className="text-xs" style={{ color: '#5F5880' }}>
                    Page {data.page} / {data.totalPages} · {data.total} items
                  </span>
                  <button onClick={() => setPage(p => Math.min(data.totalPages, p + 1))} disabled={page === data.totalPages}
                    className="text-xs px-3 py-1.5 rounded-lg"
                    style={{ background: '#F1ECFF', color: page === data.totalPages ? '#6E6794' : '#4B2E9E', border: '1px solid #D6CBFA' }}>
                    Suivant
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Modal détail item */}
      {selectedItem && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background: 'rgba(0,0,0,0.8)' }}
          onClick={() => setSelectedItem(null)}>
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              background: '#FFFFFF',
              border: '1px solid #D6CBFA',
              borderRadius: '1.25rem',
              maxWidth: '700px',
              width: '100%',
              maxHeight: '80vh',
              overflow: 'auto',
              padding: '2rem',
            }}>
            <div className="flex justify-between items-start mb-4">
              <h2 className="text-lg font-bold text-white pr-4 leading-tight">
                {selectedItem.title || 'Sans titre'}
              </h2>
              <button onClick={() => setSelectedItem(null)}
                style={{ color: '#5F5880', fontSize: '1.5rem', lineHeight: 1 }}>×</button>
            </div>

            <div className="flex flex-wrap gap-2 mb-4">
              {selectedItem.source_type && (
                <span className="text-xs px-2 py-0.5 rounded-md font-bold"
                  style={SOURCE_COLORS[selectedItem.source_type] || { background: '#D6CBFA', color: '#4B2E9E', border: '1px solid #B9AEE3' }}>
                  {selectedItem.source_type}
                </span>
              )}
              {selectedItem.language && (
                <span className="text-xs px-2 py-0.5 rounded-md"
                  style={{ background: '#D6CBFA', color: '#4B2E9E', border: '1px solid #B9AEE3' }}>
                  {LANG_FLAGS[selectedItem.language] || '🌐'} {selectedItem.language?.toUpperCase()}
                </span>
              )}
              {selectedItem.word_count > 0 && (
                <span className="text-xs px-2 py-0.5 rounded-md"
                  style={{ background: '#D6CBFA', color: '#4B2E9E', border: '1px solid #B9AEE3' }}>
                  {selectedItem.word_count.toLocaleString()} mots
                </span>
              )}
            </div>

            {selectedItem.article_url && (
              <a href={selectedItem.article_url} target="_blank" rel="noopener noreferrer"
                className="text-xs block mb-4 hover:underline"
                style={{ color: '#4B2E9E' }}>
                🔗 {selectedItem.article_url}
              </a>
            )}

            <div style={{ background: '#F1ECFF', borderRadius: '0.75rem', padding: '1rem', maxHeight: '40vh', overflow: 'auto' }}>
              <p className="text-sm leading-relaxed" style={{ color: '#150A35', whiteSpace: 'pre-wrap' }}>
                {selectedItem.content_clean || selectedItem.content_excerpt || 'Aucun contenu'}
              </p>
            </div>

            {projectId && (
              <CraapDocumentPanel
                evaluations={craapEvaluations ?? []}
                isLoading={craapLoading}
                errorMessage={
                  craapError ? describeCraapError(craapError).message : null
                }
                onRetry={() => refetchCraap()}
                onEvaluate={() =>
                  selectedItem?.id && evaluateCraapMutation.mutate(selectedItem.id)
                }
                isEvaluating={evaluateCraapMutation.isPending}
                projectId={projectId}
              />
            )}

            <div className="mt-4 grid grid-cols-2 gap-3 text-xs" style={{ color: '#5F5880' }}>
              <div>Source : {selectedItem.source_name || '—'}</div>
              <div>Traité : {formatDate(selectedItem.processed_at)}</div>
              <div>Publié : {formatDate(selectedItem.published_at)}</div>
              <div>Chars : {selectedItem.char_count?.toLocaleString() || 0}</div>
            </div>
          </div>
        </div>
      )}
    </Layout>
  );
}
