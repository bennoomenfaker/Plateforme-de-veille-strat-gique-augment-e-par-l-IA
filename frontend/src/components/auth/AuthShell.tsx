import type { ReactNode } from 'react';

/**
 * CH-2A — Coquille partagée des pages d'authentification (Violet Cristallin).
 * Présentation uniquement : aucune logique d'authentification ici.
 * Réutilisée par Login, Register, RegisterOrg (PR1) puis Forgot/Reset (PR2).
 */

export function VeilleAILogo({ light = false }: { light?: boolean }) {
  return (
    <span className="flex items-center gap-2.5">
      <span
        className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
        style={{ background: 'var(--gradient-soft)', boxShadow: 'var(--va-shadow-accent)' }}
        aria-hidden="true"
      >
        <svg className="w-5 h-5" fill="none" stroke="white" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="5" cy="12" r="2.2" fill="white" stroke="none" />
          <circle cx="19" cy="5" r="2.2" fill="white" stroke="none" />
          <circle cx="19" cy="19" r="2.2" fill="white" stroke="none" />
          <path strokeLinecap="round" strokeWidth={1.6} d="M7 11l10-4.5M7 13l10 4.5" />
        </svg>
      </span>
      <span
        className="font-bold text-lg tracking-tight"
        style={{ color: light ? 'white' : 'var(--va-text)' }}
      >
        VeilleAI
      </span>
    </span>
  );
}

/** Illustration abstraite « réseau de signaux » (SVG inline, aucun asset externe). */
export function NetworkIllustration() {
  return (
    <svg
      viewBox="0 0 420 220"
      className="w-full max-w-md mx-auto"
      role="img"
      aria-label="Réseau d'informations connectées"
    >
      <defs>
        <linearGradient id="va-net-line" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#C0B7F0" stopOpacity="0.9" />
          <stop offset="100%" stopColor="#A577FE" stopOpacity="0.35" />
        </linearGradient>
        <radialGradient id="va-net-glow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#A577FE" stopOpacity="0.5" />
          <stop offset="100%" stopColor="#A577FE" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle cx="210" cy="110" r="105" fill="url(#va-net-glow)" />
      <g stroke="url(#va-net-line)" strokeWidth="1.2" fill="none">
        <path d="M210 110 L70 55" />
        <path d="M210 110 L130 165" />
        <path d="M210 110 L300 45" />
        <path d="M210 110 L340 130" />
        <path d="M210 110 L255 180" />
        <path d="M70 55 L300 45" opacity="0.45" />
        <path d="M130 165 L340 130" opacity="0.45" />
        <path d="M70 55 L130 165" opacity="0.35" />
        <path d="M300 45 L340 130" opacity="0.35" />
      </g>
      <g fill="#F6F7FC">
        <circle cx="70" cy="55" r="4" />
        <circle cx="130" cy="165" r="4" />
        <circle cx="300" cy="45" r="4" />
        <circle cx="340" cy="130" r="4" />
        <circle cx="255" cy="180" r="3.5" />
      </g>
      <circle cx="210" cy="110" r="10" fill="#A577FE" stroke="#F6F7FC" strokeWidth="2.5" />
      <circle cx="210" cy="110" r="20" fill="none" stroke="#C0B7F0" strokeOpacity="0.55" strokeWidth="1.2" />
    </svg>
  );
}

interface AuthAsideProps {
  title: string;
  subtitle: string;
  advantages: string[];
  children?: ReactNode;
}

/** Panneau latéral desktop (≥ lg) : logo, titre, illustration, avantages. */
export function AuthAside({ title, subtitle, advantages, children }: AuthAsideProps) {
  return (
    <aside
      className="hidden lg:flex lg:w-1/2 flex-col justify-between p-12 relative overflow-hidden"
      style={{
        background:
          'linear-gradient(150deg, var(--color-deep-violet) 0%, #24104f 55%, var(--color-lavender-crystal) 135%)',
      }}
    >
      <VeilleAILogo light />
      <div className="py-8">
        <h2 className="text-[2rem] font-bold mb-3 leading-snug max-w-md" style={{ color: '#FFFFFF' }}>{title}</h2>
        <p className="text-sm leading-relaxed max-w-md" style={{ color: 'var(--color-soft-lavender)' }}>
          {subtitle}
        </p>
        <div className="mt-8">
          <NetworkIllustration />
        </div>
        {children}
      </div>
      <ul className="space-y-2.5">
        {advantages.map((a) => (
          <li key={a} className="flex items-center gap-2.5 text-sm" style={{ color: 'var(--color-ghost-white-crystal)' }}>
            <svg className="w-4 h-4 shrink-0" fill="none" stroke="var(--color-lavender-crystal)" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.4} d="M5 13l4 4L19 7" />
            </svg>
            {a}
          </li>
        ))}
      </ul>
    </aside>
  );
}

/** Carte cristalline centrée (fond translucide maîtrisé + bordure lavande fine). */
export function AuthCard({ children }: { children: ReactNode }) {
  return (
    <div className="flex-1 flex items-center justify-center p-5 sm:p-8" style={{ background: 'var(--va-canvas)' }}>
      <div
        className="w-full max-w-md p-6 sm:p-8 min-h-[46rem] flex flex-col"
        style={{
          background: 'var(--va-surface-elevated)',
          border: '1px solid var(--va-border)',
          borderRadius: 'var(--va-radius-card)',
          boxShadow: 'var(--va-shadow-card)',
        }}
      >
        {children}
      </div>
    </div>
  );
}

export const authInputClass =
  'w-full bg-[var(--va-surface-sunken)] border border-[var(--va-border)] text-[var(--va-text)] rounded-[var(--va-radius-control)] px-3.5 py-2.5 text-sm placeholder:text-[var(--va-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--va-accent)] focus:border-[var(--va-accent)]';

export const authPrimaryBtnClass =
  'w-full font-semibold py-2.5 rounded-[var(--va-radius-control)] text-sm transition disabled:opacity-50 disabled:cursor-not-allowed';
export const authPrimaryBtnStyle = {
  background: 'var(--gradient-soft)',
  color: '#FFFFFF',
  boxShadow: 'var(--va-shadow-accent)',
} as const;
