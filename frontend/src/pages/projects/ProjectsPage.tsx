import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import Layout from '../../components/layout/Layout';
import api from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { useOrgRole } from '../../hooks/useOrgRole';

export default function ProjectsPage() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { canWrite, role } = useOrgRole();

  const canCreateOrModify = (user?.type_utilisateur === 'INDIVIDUEL' && !role) || canWrite;

  const [tab, setTab] = useState<'active' | 'closed'>('active');

  const { data: activeData, isLoading: loadingActive } = useQuery({
    queryKey: ['projects', 'active'],
    queryFn: () => api.get('/projects').then(r => r.data),
    enabled: tab === 'active',
  });

  const { data: closedData, isLoading: loadingClosed } = useQuery({
    queryKey: ['projects', 'closed'],
    queryFn: () => api.get('/projects/archived').then(r => r.data),
    enabled: tab === 'closed',
  });

  const archiveMutation = useMutation({
    mutationFn: (id: string) => api.patch(`/projects/${id}/archive`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['projects', 'active'] });
      queryClient.invalidateQueries({ queryKey: ['projects', 'closed'] });
    },
  });

  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<'recent' | 'name'>('recent');
  const data = tab === 'active' ? activeData : closedData;
  const isLoading = tab === 'active' ? loadingActive : loadingClosed;
  const allProjects = tab === 'active'
    ? [...(data?.individual || []), ...(data?.organisation || [])]
    : (Array.isArray(data) ? data : []);

  const shown = allProjects
    .filter((p) => (p.nom ?? '').toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a, b) =>
      sort === 'name' ? String(a.nom).localeCompare(String(b.nom), 'fr') : String(b.created_at).localeCompare(String(a.created_at)),
    );

  return (
    <Layout>
      <div className="p-4 sm:p-8 max-w-5xl mx-auto">
        <div className="flex items-end justify-between mb-6">
          <div>
            <p className="text-xs font-semibold uppercase tracking-widest mb-2" style={{color:'var(--va-accent-text)'}}>Gestion</p>
            <h1 className="text-2xl font-bold text-white">Projets de veille</h1>
            <p className="text-sm mt-1" style={{color:'var(--va-text-muted)'}}>{shown.length} projet(s) affiché(s) sur {allProjects.length}</p>
          </div>
          {canCreateOrModify && tab === 'active' && (
            <button
              onClick={() => navigate('/projects/new')}
              className="inline-flex items-center gap-2 text-sm font-semibold px-5 py-2.5 rounded-xl transition"
              style={{background:'var(--gradient-soft)', color:'white'}}>
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M12 4v16m8-8H4" />
              </svg>
              Nouveau projet
            </button>
          )}
        </div>

        {/* Tabs */}
        <div className="flex gap-2 mb-6">
          <button onClick={() => setTab('active')}
            className="px-4 py-2 rounded-xl text-sm font-semibold transition"
            style={tab === 'active'
              ? { background: 'var(--gradient-soft)', color: 'white' }
              : { background: 'var(--va-surface)', color: 'var(--va-text-muted)', border: '1px solid var(--va-border)' }
            }>
            Actifs
          </button>
          <button onClick={() => setTab('closed')}
            className="px-4 py-2 rounded-xl text-sm font-semibold transition"
            style={tab === 'closed'
              ? { background: 'linear-gradient(135deg,#f59e0b,#B58DFF)', color: 'white' }
              : { background: 'var(--va-surface)', color: 'var(--va-text-muted)', border: '1px solid var(--va-border)' }
            }>
            Clôturés / Archivés
          </button>
        </div>

        <div className="flex flex-wrap gap-2 mb-4">
          <input type="search" aria-label="Rechercher un projet" placeholder="Rechercher un projet" value={search}
            onChange={(e) => setSearch(e.target.value)} className="rounded-lg px-3 py-2 text-sm flex-1 min-w-48"
            style={{ background: 'var(--va-surface)', border: '1px solid var(--va-border)', color: 'var(--va-text)' }} />
          <select aria-label="Trier" value={sort} onChange={(e) => setSort(e.target.value as 'recent' | 'name')} className="rounded-lg px-3 py-2 text-sm"
            style={{ background: 'var(--va-surface)', border: '1px solid var(--va-border)', color: 'var(--va-text)' }}>
            <option value="recent">Plus récents</option>
            <option value="name">Par nom</option>
          </select>
        </div>

        {isLoading ? (
          <div className="text-center py-16 text-sm" style={{color:'var(--va-text-muted)'}}>Chargement...</div>
        ) : allProjects.length === 0 ? (
          <div className="rounded-2xl py-20 text-center" style={{background:'var(--va-surface)', border:'1px solid var(--va-border)'}}>
            <div className="w-14 h-14 rounded-2xl flex items-center justify-center mx-auto mb-5" style={{background:'rgba(165,119,255,0.1)'}}>
              <svg className="w-6 h-6" style={{color:'var(--va-accent-text)'}} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z" />
              </svg>
            </div>
            <p className="font-semibold mb-1 text-white">
              {tab === 'active' ? "Aucun projet actif" : "Aucun projet clôturé ou archivé"}
            </p>
            <p className="text-sm mb-6" style={{color:'var(--va-text-muted)'}}>
              {tab === 'active'
                ? (canCreateOrModify ? 'Créez votre premier projet de veille' : 'Aucun projet disponible pour le moment')
                : 'Les projets clôturés et archivés apparaîtront ici'}
            </p>
            {tab === 'active' && canCreateOrModify && (
              <button onClick={() => navigate('/projects/new')}
                className="inline-flex items-center gap-2 text-sm font-bold px-6 py-2.5 rounded-xl"
                style={{background:'var(--gradient-soft)', color:'white'}}>
                Créer mon premier projet
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {shown.map(project => (
              <div key={project.id} className="rounded-2xl overflow-hidden transition group hover:scale-[1.01]"
                style={{background:'var(--va-surface)', border:'1px solid var(--va-border)'}}>
                <div className="h-1" style={{background: project.isActive ? 'linear-gradient(90deg,#A577FF,#C8AAFF)' : project.end_date ? 'linear-gradient(90deg,#f59e0b,#B58DFF)' : 'linear-gradient(90deg,var(--va-border-strong),var(--va-border))'}}></div>
                <div className="p-5">
                  <div className="flex items-start justify-between mb-4">
                    <div className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
                      style={{background:'linear-gradient(135deg,rgba(165,119,255,0.2),rgba(165,119,255,0.2))'}}>
                      <svg className="w-5 h-5" style={{color:'var(--va-text-secondary)'}} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
                      </svg>
                    </div>
                    <span className="text-xs px-2.5 py-1 rounded-full font-semibold"
                      style={project.isActive
                        ? {background:'rgba(16,185,129,0.1)', color:'var(--va-success)', border:'1px solid rgba(16,185,129,0.2)'}
                        : project.end_date
                          ? {background:'rgba(251,191,36,0.1)', color:'var(--va-warning)', border:'1px solid rgba(251,191,36,0.2)'}
                          : {background:'rgba(107,114,128,0.1)', color:'var(--va-text-secondary)', border:'1px solid rgba(107,114,128,0.2)'}
                      }>
                      {project.isActive ? 'Actif' : project.end_date ? 'Clôturé' : 'Archivé'}
                    </span>
                  </div>
                  <h3 className="font-bold text-white mb-1 group-hover:text-[var(--va-text-secondary)] transition text-sm">{project.nom}</h3>
                  <p className="text-xs mb-3 line-clamp-2" style={{color:'var(--va-text-muted)', lineHeight:'1.6'}}>
                    {project.description || 'Aucune description'}
                  </p>
                  <div className="flex flex-wrap gap-1.5 mb-4 min-h-5">
                    {project.keywords?.slice(0, 3).map((kw: string) => (
                      <span key={kw} className="text-xs px-2 py-0.5 rounded-md font-medium"
                        style={{background:'rgba(165,119,255,0.1)', color:'var(--va-accent-text)', border:'1px solid rgba(165,119,255,0.15)'}}>
                        {kw}
                      </span>
                    ))}
                  </div>
                  <div className="flex gap-2 pt-3" style={{borderTop:'1px solid var(--va-border)'}}>
                    <button onClick={() => navigate(`/projects/${project.id}`)}
                      className="flex-1 text-center py-2 rounded-xl text-sm font-bold transition"
                      style={{background:'var(--gradient-soft)', color:'white'}}>
                      Ouvrir
                    </button>
                    {canCreateOrModify && project.isActive && (
                      <button onClick={() => archiveMutation.mutate(project.id)}
                        className="px-3 py-2 rounded-xl transition"
                        style={{border:'1px solid var(--va-border)', color:'var(--va-text-muted)'}}>
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M5 8h14M5 8a2 2 0 110-4h14a2 2 0 110 4M5 8v10a2 2 0 002 2h10a2 2 0 002-2V8m-9 4h4" />
                        </svg>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </Layout>
  );
}
