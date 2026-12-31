import { useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import Layout from '../../components/layout/Layout';
import { formatApiError, rawItemsService, uploadService } from '../../services/api';
import type { RawItem } from '../../types';

const SOURCE_TYPE_COLORS: Record<string, { bg: string; color: string; border: string }> = {
  RSS:    { bg: 'rgba(165,119,255,0.1)',  color: 'var(--va-text-secondary)', border: 'rgba(165,119,255,0.2)' },
  WEB:    { bg: 'rgba(16,185,129,0.1)', color: 'var(--va-success)', border: 'rgba(16,185,129,0.2)' },
  PDF:    { bg: 'rgba(239,68,68,0.1)',  color: 'var(--va-danger)', border: 'rgba(239,68,68,0.2)'  },
  UPLOAD: { bg: 'rgba(251,191,36,0.1)', color: 'var(--va-warning)', border: 'rgba(251,191,36,0.2)' },
};

export default function ProjectRawItemsPage() {
  const { id: projectId } = useParams<{ id: string }>();
  const [page, setPage] = useState(1);
  const [filter, setFilter] = useState<string>('ALL');
  const [search, setSearch] = useState('');
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState('');
  const limit = 20;

  const { data, isLoading, refetch } = useQuery({
    queryKey: ['raw-items-project', projectId, page],
    queryFn: () => rawItemsService.getByProject(projectId!, page, limit).then(r => r.data),
    enabled: !!projectId,
  });

  const handleOpenDocument = async (rawItemId: string) => {
    setPreviewError('');
    setOpeningId(rawItemId);
    try {
      await uploadService.openDocument(rawItemId);
    } catch (err) {
      setPreviewError(formatApiError(err, "Impossible d'ouvrir le document."));
    } finally {
      setOpeningId(null);
    }
  };

  const items: RawItem[] = data?.data || [];
  const filtered = items.filter(item => {
    const matchType = filter === 'ALL' || item.source_type?.toUpperCase() === filter;
    const matchSearch = !search ||
      item.title?.toLowerCase().includes(search.toLowerCase()) ||
      item.source_name?.toLowerCase().includes(search.toLowerCase());
    return matchType && matchSearch;
  });

  const formatDate = (d?: string) => {
    if (!d) return '—';
    return new Date(d).toLocaleDateString('fr-FR', {
      day: '2-digit', month: '2-digit', year: 'numeric',
      hour: '2-digit', minute: '2-digit',
    });
  };

  const inputStyle: React.CSSProperties = {
    background: 'var(--va-canvas)',
    border: '1px solid var(--va-border)',
    color: 'white',
    borderRadius: '0.625rem',
    padding: '0.5rem 0.875rem',
    fontSize: '0.8125rem',
    outline: 'none',
  };

  return (
    <Layout>
      <div className="p-4 sm:p-8 max-w-6xl mx-auto">

        {/* Breadcrumb */}
        <div className="flex items-center gap-2 mb-6 text-xs" style={{ color: 'var(--va-text-secondary)' }}>
          <Link to="/projects" className="hover:text-white transition">Projets</Link>
          <span>/</span>
          <Link to={`/projects/${projectId}`} className="hover:text-white transition">Projet</Link>
          <span>/</span>
          <span className="text-[var(--va-text)]">Données brutes</span>
        </div>

        <div className="flex items-end justify-between mb-6">
          <div>
            <h1 className="text-2xl font-bold text-white">Données brutes collectées</h1>
            <p className="text-sm mt-1" style={{ color: 'var(--va-text-secondary)' }}>
              {data?.total || 0} item(s) au total
            </p>
          </div>
          <Link to={`/projects/${projectId}/cockpit`} className="text-sm font-semibold underline ml-auto mr-3">
            Tableau de bord et traitement
          </Link>
          <button onClick={() => refetch()}
            className="text-sm font-semibold px-4 py-2 rounded-lg transition cursor-pointer"
            style={{ background: 'rgba(165,119,255,0.12)', color: 'var(--va-text-secondary)', border: '1px solid rgba(165,119,255,0.25)' }}>
            Actualiser
          </button>
        </div>

        {previewError && (
          <div className="mb-4 px-4 py-2.5 rounded-lg text-xs border"
            style={{ background: 'rgba(239,68,68,0.1)', color: 'var(--va-danger)', borderColor: 'rgba(239,68,68,0.28)' }}>
            {previewError}
          </div>
        )}

        {/* Filtres */}
        <div className="flex flex-wrap items-center gap-3 mb-6">
          <input
            style={{ ...inputStyle, minWidth: '220px' }}
            placeholder="Rechercher par titre ou source…"
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
          <div className="flex gap-2">
            {['ALL', 'RSS', 'WEB', 'PDF', 'UPLOAD'].map(type => (
              <button
                key={type}
                onClick={() => setFilter(type)}
                className="text-xs font-semibold px-3 py-1.5 rounded-lg transition cursor-pointer"
                style={filter === type
                  ? { background: '#A577FF', color: 'white' }
                  : { background: 'var(--va-surface)', color: 'var(--va-text-secondary)', border: '1px solid var(--va-border)' }
                }>
                {type === 'ALL' ? 'Tous' : type}
              </button>
            ))}
          </div>
        </div>

        {/* Table */}
        <div style={{ background: 'var(--va-surface)', border: '1px solid var(--va-border)', borderRadius: '0.875rem' }}
          className="overflow-x-auto">

          {isLoading ? (
            <div className="py-16 text-center text-sm" style={{ color: 'var(--va-text-muted)' }}>
              Chargement…
            </div>
          ) : filtered.length === 0 ? (
            <div className="py-16 text-center">
              <p className="text-sm font-medium" style={{ color: 'var(--va-text-secondary)' }}>
                {search || filter !== 'ALL' ? 'Aucun résultat pour ce filtre' : 'Aucune donnée collectée'}
              </p>
              <p className="text-xs mt-1" style={{ color: 'var(--va-text-muted)' }}>
                {!search && filter === 'ALL' && 'Lancez une collecte depuis un plan pour voir les données ici.'}
              </p>
            </div>
          ) : (
            <>
              {/* Header tableau */}
              <div className="grid min-w-[680px] px-5 py-3 text-[10px] font-bold uppercase tracking-widest"
                style={{
                  gridTemplateColumns: '80px 1fr 140px 140px 110px',
                  color: 'var(--va-text-muted)',
                  borderBottom: '1px solid var(--va-border)',
                  background: 'var(--va-canvas)',
                }}>
                <span>Type</span>
                <span>Titre / Fichier</span>
                <span>Source</span>
                <span>Collecté le</span>
                <span>Publié le</span>
              </div>

              {filtered.map((item) => {
                const style = SOURCE_TYPE_COLORS[item.source_type?.toUpperCase()] || SOURCE_TYPE_COLORS.RSS;
                const hasStoredFile = Boolean(item.file_path || item.file_name);
                return (
                  <div key={item.id}
                    className="grid min-w-[680px] px-5 py-4 items-start hover:bg-white/[0.03] transition"
                    style={{
                      gridTemplateColumns: '80px 1fr 140px 140px 110px',
                      borderBottom: '1px solid var(--va-border)',
                    }}>
                    <div>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-md"
                        style={{ background: style.bg, color: style.color, border: `1px solid ${style.border}` }}>
                        {item.source_type}
                      </span>
                    </div>
                    <div className="min-w-0 pr-4">
                      <p className="text-sm font-semibold text-white leading-snug mb-1 line-clamp-2">
                        {item.title || 'Sans titre'}
                        {item.metadata?.ingestion?.channel === 'N8N' && (
                          <span className="ml-2 text-xs rounded px-1.5" style={{ border: '1px solid var(--va-border-strong)' }}>via n8n</span>
                        )}
                        {item.metadata?.outside_keywords && (
                          <span className="ml-2 text-xs rounded px-1.5" style={{ border: '1px solid var(--va-warning)', color: 'var(--va-warning)' }}>hors mots clés</span>
                        )}
                      </p>
                      {item.article_url && (
                        <a href={item.article_url} target="_blank" rel="noopener noreferrer"
                          className="text-xs truncate block hover:underline"
                          style={{ color: 'var(--va-text-secondary)' }}>
                          {item.article_url}
                        </a>
                      )}
                      {hasStoredFile && (
                        <div className="flex items-center gap-2 mt-1">
                          <span className="text-xs truncate" style={{ color: 'var(--va-text-secondary)' }}>
                            {item.file_name || item.file_path?.split('/').pop()}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleOpenDocument(item.id)}
                            disabled={openingId === item.id}
                            className="text-[11px] font-semibold px-2 py-0.5 rounded border shrink-0 cursor-pointer disabled:opacity-50"
                            style={{ background: 'rgba(165,119,255,0.1)', color: 'var(--va-text-secondary)', borderColor: 'rgba(165,119,255,0.28)' }}>
                            {openingId === item.id ? 'Ouverture…' : 'Ouvrir'}
                          </button>
                        </div>
                      )}
                    </div>
                    <div title={item.source_name ?? undefined} className="truncate min-w-0 pr-3 text-xs" style={{ color: 'var(--va-text-secondary)' }}>
                      {item.source_name || '—'}
                    </div>
                    <div className="text-xs" style={{ color: 'var(--va-text-secondary)' }}>
                      {formatDate(item.fetched_at)}
                    </div>
                    <div className="text-xs" style={{ color: 'var(--va-text-secondary)' }}>
                      {formatDate(item.published_at)}
                    </div>
                  </div>
                );
              })}

              {/* Pagination */}
              {data && data.totalPages > 1 && (
                <div className="px-5 py-4 flex items-center justify-between"
                  style={{ borderTop: '1px solid var(--va-border)' }}>
                  <button
                    onClick={() => setPage(p => Math.max(1, p - 1))}
                    disabled={page === 1}
                    className="text-xs px-3 py-1.5 rounded-lg transition cursor-pointer disabled:opacity-40"
                    style={{
                      background: 'rgba(165,119,255,0.1)',
                      color: 'var(--va-text-secondary)',
                      border: '1px solid var(--va-border)',
                    }}>
                    Précédent
                  </button>
                  <span className="text-xs" style={{ color: 'var(--va-text-secondary)' }}>
                    Page {data.page} / {data.totalPages} · {data.total} items
                  </span>
                  <button
                    onClick={() => setPage(p => Math.min(data.totalPages, p + 1))}
                    disabled={page === data.totalPages}
                    className="text-xs px-3 py-1.5 rounded-lg transition cursor-pointer disabled:opacity-40"
                    style={{
                      background: 'rgba(165,119,255,0.1)',
                      color: 'var(--va-text-secondary)',
                      border: '1px solid var(--va-border)',
                    }}>
                    Suivant
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </Layout>
  );
}
