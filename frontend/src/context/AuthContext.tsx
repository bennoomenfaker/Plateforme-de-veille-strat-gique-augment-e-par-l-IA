import { createContext, useContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import type { User } from '../types';
import api, { authService } from '../services/api';

/**
 * Contexte d'authentification.
 *
 * Les jetons sont dans des cookies `HttpOnly` : ils ne sont ni lisibles ni
 * stockés par le frontend. Seul l'utilisateur d'affichage est conservé en
 * mémoire, et jamais utilisé comme source d'autorité (le backend revérifie
 * chaque requête).
 */
interface AuthContextType {
  user: User | null;
  isLoading: boolean;
  login: (user: User) => void;
  updateUser: (user: User) => void;
  refreshUser: () => Promise<void>;
  logout: () => Promise<void>;
  isAuthenticated: boolean;
  isOrganisation: boolean;
  isIndividuel: boolean;
  getRedirectPath: () => string;
}

const AuthContext = createContext<AuthContextType | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  // Amorçage : la session est déterminée par le cookie, pas par un stockage local.
  useEffect(() => {
    let cancelled = false;
    api
      .get('/auth/me', { skipAuthRefresh: true } as any)
      .then((res) => {
        if (!cancelled) setUser(res.data);
      })
      .catch(() => {
        if (!cancelled) setUser(null);
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const login = (userData: User) => {
    setUser(userData);
  };

  const updateUser = (userData: User) => {
    setUser(userData);
  };

  const refreshUser = async () => {
    try {
      const res = await api.get('/auth/me');
      setUser(res.data);
    } catch {
      setUser(null);
    }
  };

  const logout = async () => {
    try {
      // Révocation serveur du refresh token + suppression des cookies.
      await authService.logout();
    } catch {
      // La session locale doit disparaître même si l'API est injoignable.
    }
    setUser(null);
  };

  const getRedirectPath = () => {
    if (!user) return '/login';
    if (user.type_utilisateur === 'ORGANISATION') return '/organisation';
    return '/dashboard';
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        isLoading,
        login,
        updateUser,
        refreshUser,
        logout,
        isAuthenticated: !!user,
        isOrganisation: user?.type_utilisateur === 'ORGANISATION',
        isIndividuel: user?.type_utilisateur === 'INDIVIDUEL',
        getRedirectPath,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within AuthProvider');
  return context;
}
