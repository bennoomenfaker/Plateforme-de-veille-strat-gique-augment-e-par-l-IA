import { useEffect } from 'react';

interface ToastProps {
  message: string;
  type?: 'error' | 'success' | 'info';
  onClose: () => void;
  duration?: number;
}

const TOAST_STYLES: Record<NonNullable<ToastProps['type']>, { icon: string; label: string; style: React.CSSProperties }> = {
  error: {
    icon: '⚠',
    label: 'Erreur',
    style: {
      background: 'var(--va-surface-elevated)',
      border: '1px solid var(--va-danger)',
      borderLeft: '4px solid var(--va-danger)',
      color: 'var(--va-text)',
      boxShadow: 'var(--va-shadow-card)',
    },
  },
  success: {
    icon: '✓',
    label: 'Succès',
    style: {
      background: 'var(--va-surface-elevated)',
      border: '1px solid var(--va-success)',
      borderLeft: '4px solid var(--va-success)',
      color: 'var(--va-text)',
      boxShadow: 'var(--va-shadow-card)',
    },
  },
  info: {
    icon: 'ℹ',
    label: 'Information',
    style: {
      background: 'var(--va-surface-elevated)',
      border: '1px solid var(--va-accent)',
      borderLeft: '4px solid var(--va-accent)',
      color: 'var(--va-text)',
      boxShadow: 'var(--va-shadow-card)',
    },
  },
};

/**
 * Toast Crystal Violet (harmonisation UI/UX) : surface tokenisée
 * (`--va-surface-elevated`), accent latéral sémantique, rôle ARIA adapté
 * (alert pour les erreurs, status pour les confirmations) et fermeture
 * accessible au clavier. API inchangée : message / type / onClose / duration.
 */
export default function Toast({ message, type = 'error', onClose, duration = 5000 }: ToastProps) {
  useEffect(() => {
    const timer = setTimeout(onClose, duration);
    return () => clearTimeout(timer);
  }, [onClose, duration]);

  const current = TOAST_STYLES[type];

  return (
    <div
      className="fixed top-4 right-4 z-50 animate-fade-in max-w-[calc(100vw-2rem)]"
      role={type === 'error' ? 'alert' : 'status'}
      aria-live={type === 'error' ? 'assertive' : 'polite'}
    >
      <div
        className="border rounded-xl px-4 py-3 text-sm flex items-start gap-3"
        style={{ ...current.style, borderRadius: 'var(--va-radius-control)' }}
      >
        <span aria-hidden="true" className="font-bold leading-none mt-0.5 shrink-0">{current.icon}</span>
        <span className="flex-1 leading-snug">
          <span className="sr-only">{current.label} : </span>
          {message}
        </span>
        <button
          onClick={onClose}
          aria-label="Fermer la notification"
          className="opacity-70 hover:opacity-100 text-lg leading-none shrink-0 px-1"
        >
          &times;
        </button>
      </div>
    </div>
  );
}
