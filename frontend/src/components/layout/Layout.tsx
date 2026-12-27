import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { alertsService } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { getStoredTheme, toggleTheme, type ThemeMode } from '../../utils/theme';

const navItems = [
  { path: '/dashboard', label: 'Dashboard', icon: 'M4 5a1 1 0 011-1h14a1 1 0 011 1v2a1 1 0 01-1 1H5a1 1 0 01-1-1V5zM4 13a1 1 0 011-1h6a1 1 0 011 1v6a1 1 0 01-1 1H5a1 1 0 01-1-1v-6zM16 13a1 1 0 011-1h2a1 1 0 011 1v6a1 1 0 01-1 1h-2a1 1 0 01-1-1v-6z' },
  { path: '/projects', label: 'Projets', icon: 'M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z' },
  { path: '/graph', label: 'Graph', icon: 'M4 7v10c0 2.21 3.582 4 8 4s8-1.79 8-4V7M4 7c0 2.21 3.582 4 8 4s8-1.79 8-4M4 7c0-2.21 3.582-4 8-4s8 1.79 8-4m0 5c0 2.21-3.582 4-8 4s-8-1.79-8-4' },
  { path: '/organisation', label: 'Organisation', icon: 'M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z' },
  { path: '/alertes', label: 'Alertes', icon: 'M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9' },
  { path: '/settings', label: 'Réglages', icon: 'M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z M15 12a3 3 0 11-6 0 3 3 0 016 0z' },
];

function Logo() {
  return (
    <Link to="/dashboard" className="flex items-center gap-2.5 group">
      <div className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border"
        style={{ background: 'var(--va-surface)', borderColor: 'var(--va-border)', boxShadow: '0 0 0 1px var(--va-accent-soft)' }}>
        <svg className="w-4 h-4 text-[var(--va-text-secondary)]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
        </svg>
      </div>
      <div className="leading-tight">
        <span className="font-bold text-[var(--va-text)] text-sm tracking-tight block group-hover:text-white">VeilleAI</span>
        <span className="text-[10px] font-medium block" style={{ color: '#A19DAE' }}>Veille stratégique IA</span>
      </div>
    </Link>
  );
}

export default function Layout({ children }: { children: React.ReactNode }) {
  const { user, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [theme, setTheme] = useState<ThemeMode>(() => getStoredTheme());

  useEffect(() => {
    const onChange = (e: Event) => {
      const detail = (e as CustomEvent<ThemeMode>).detail;
      if (detail === 'dark' || detail === 'light') setTheme(detail);
    };
    window.addEventListener('veilleai-theme-changed', onChange);
    return () => window.removeEventListener('veilleai-theme-changed', onChange);
  }, []);

  const { data: unreadData } = useQuery({
    queryKey: ['alerts-unread'],
    queryFn: () => alertsService.getUnreadCount().then(r => r.data),
    refetchInterval: 60000,
  });
  const unreadCount = unreadData?.unread ?? 0;

  const isActive = (path: string) =>
    location.pathname === path || location.pathname.startsWith(path + '/');

  // Fermer le tiroir à chaque changement de route
  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  // Fermer avec Échap
  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mobileOpen]);

  const sidebarContent = (
    <>
      {/* Logo */}
      <div className="px-4 py-4 border-b flex items-center justify-between gap-2" style={{ borderColor: 'var(--va-border)' }}>
        <Logo />
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          aria-label="Fermer le menu"
          className="lg:hidden p-1.5 rounded-lg hover:bg-white/10 transition"
          style={{ color: '#C8AAFF' }}>
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      {/* Nav principal */}
      <nav className="px-3 py-4 space-y-0.5 overflow-y-auto" aria-label="Navigation principale">
        <p className="text-[10px] font-semibold uppercase tracking-widest px-3 mb-2" style={{ color: '#A19DAE' }}>Espace de travail</p>
        {navItems.map(item => {
          const active = isActive(item.path);
          return (
            <Link key={item.path} to={item.path}
              aria-current={active ? 'page' : undefined}
              className={`flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition ${
                active ? 'text-white' : 'hover:bg-white/5 hover:text-[var(--va-text)]'
              }`}
              style={active
                ? { background: 'var(--va-accent-soft)', color: 'var(--va-text)', boxShadow: 'inset 2px 0 0 var(--va-accent)' }
                : { color: '#C8AAFF' }
              }>
              <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.75} d={item.icon} />
              </svg>
              <span className="flex-1">{item.label}</span>
              {item.path === '/alertes' && unreadCount > 0 && (
                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full min-w-4 text-center"
                  style={{ background: '#ef4444', color: 'white' }}>
                  {unreadCount > 99 ? '99+' : unreadCount}
                </span>
              )}
            </Link>
          );
        })}
      </nav>

      {/* Spacer */}
      <div className="flex-1" />

      {/* User + logout */}
      <div className="px-3 py-4 border-t" style={{ borderColor: 'var(--va-border)' }}>
        <button
          type="button"
          onClick={() => setTheme(toggleTheme(theme))}
          aria-pressed={theme === 'light'}
          aria-label={theme === 'dark' ? 'Passer en thème clair' : 'Passer en thème sombre'}
          className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-xs font-medium transition hover:bg-white/5 mb-1"
          style={{ color: 'var(--va-text-secondary)' }}>
          <span aria-hidden="true" className="w-4 h-4 shrink-0 flex items-center justify-center">
            {theme === 'dark' ? (
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.75} d="M12 3v1m0 16v1m8.66-17.66l-.71.71M4.34 19.66l-.71.71M21 12h-1M4 12H3m17.66 5.66l-.71-.71M4.34 4.34l-.71-.71M16 12a4 4 0 11-8 0 4 4 0 018 0z" /></svg>
            ) : (
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.75} d="M21 12.79A9 9 0 1111.21 3 7 7 0 0021 12.79z" /></svg>
            )}
          </span>
          <span className="flex-1 text-left">Thème {theme === 'dark' ? 'sombre' : 'clair'}</span>
          <span className="text-[10px]" style={{ color: 'var(--va-text-muted)' }}>{theme === 'dark' ? '→ clair' : '→ sombre'}</span>
        </button>
        <Link to="/profile"
          className="flex items-center gap-3 px-3 py-2.5 rounded-lg mb-1 transition hover:bg-white/5">
          <div className="w-7 h-7 rounded-full flex items-center justify-center text-white text-xs font-bold shrink-0 overflow-hidden"
            style={{ background: 'var(--gradient-soft)' }}>
            {user?.photo_url
              ? <img src={user.photo_url.startsWith('http') ? user.photo_url : `/api${user.photo_url}`} alt="" className="w-full h-full object-cover" />
              : user?.nom?.charAt(0).toUpperCase()
            }
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-xs font-semibold truncate" style={{ color: 'var(--va-text)' }}>{user?.nom}</p>
            <p className="text-xs truncate" style={{ color: 'var(--va-text-muted)' }}>{user?.email}</p>
          </div>
        </Link>
        <button onClick={async () => { await logout(); navigate('/login'); }}
          className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-xs font-medium transition"
          style={{ color: '#ef4444' }}>
          <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
          </svg>
          Se déconnecter
        </button>
      </div>
    </>
  );

  return (
    <div className="flex h-dvh" style={{ background: 'var(--va-canvas)', backgroundImage: 'var(--gradient-glow)', backgroundRepeat: 'no-repeat', backgroundAttachment: 'fixed' }}>
      {/* Sidebar desktop */}
      <aside className="hidden lg:flex w-60 flex-col border-r shrink-0" style={{ background: 'var(--va-surface)', borderColor: 'var(--va-border)' }}>
        {sidebarContent}
      </aside>

      {/* Tiroir mobile + overlay */}
      <div
        className={`fixed inset-0 z-40 bg-black/60 transition-opacity lg:hidden ${mobileOpen ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
        onClick={() => setMobileOpen(false)}
        aria-hidden="true"
      />
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-64 max-w-[85vw] flex flex-col border-r transition-transform duration-200 ease-out lg:hidden ${mobileOpen ? 'translate-x-0' : '-translate-x-full'}`}
        style={{ background: 'var(--va-surface)', borderColor: 'var(--va-border)' }}
        aria-hidden={!mobileOpen}>
        {sidebarContent}
      </aside>

      {/* Colonne principale */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Barre mobile */}
        <header className="lg:hidden flex items-center gap-3 px-4 h-14 border-b shrink-0"
          style={{ background: 'var(--va-surface)', borderColor: 'var(--va-border)' }}>
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            aria-label="Ouvrir le menu"
            aria-expanded={mobileOpen}
            className="p-2 -ml-1 rounded-lg hover:bg-white/10 transition"
            style={{ color: '#C8AAFF' }}>
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
            </svg>
          </button>
          <Logo />
          {unreadCount > 0 && (
            <Link to="/alertes" className="ml-auto flex items-center gap-1.5 text-xs font-semibold"
              style={{ color: '#f87171' }}>
              <span className="w-1.5 h-1.5 rounded-full" style={{ background: '#ef4444' }} />
              {unreadCount > 99 ? '99+' : unreadCount}
            </Link>
          )}
        </header>

        <main className="flex-1 min-h-0 min-w-0 overflow-auto" style={{ background: 'transparent' }}>
          {children}
        </main>
      </div>
    </div>
  );
}
