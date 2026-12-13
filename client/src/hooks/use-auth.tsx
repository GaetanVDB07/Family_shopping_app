import { createContext, useContext, useEffect, useState, useMemo, useCallback, ReactNode } from 'react';
import { User, Session } from '@supabase/supabase-js';
import type { Retailer } from '@shared/retailers';
import supabase from '@/lib/supabase';
import { setAuthTokenGetter } from '@/lib/queryClient';
import { clearFamilySnapshot } from '@/lib/family-snapshot';
import { purgeGrocerySnapshots } from '@/lib/offline-grocery-cache';

interface AuthContextType {
  user: User | null;
  session: Session | null;
  loading: boolean;
  isPasswordRecovery: boolean;
  signUp: (email: string, password: string, name?: string) => Promise<any>;
  signIn: (email: string, password: string) => Promise<any>;
  signOut: () => Promise<any>;
  resetPasswordForEmail: (email: string) => Promise<any>;
  updatePassword: (password: string) => Promise<any>;
  saveFavoriteStores: (stores: Retailer[]) => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [isPasswordRecovery, setIsPasswordRecovery] = useState(false);

  useEffect(() => {
    let active = true;
    let receivedAuthEvent = false;
    let previousUserId: string | null = null;
    const applySession = (next: Session | null) => {
      if (!active) return;
      const nextId = next?.user.id ?? null;
      setAuthTokenGetter(() => next?.access_token ?? null, nextId);
      if (previousUserId && previousUserId !== nextId) {
        clearFamilySnapshot(previousUserId);
        purgeGrocerySnapshots(previousUserId);
        setIsPasswordRecovery(false);
      }
      previousUserId = nextId;
      setSession(next);
      setUser(next?.user ?? null);
      setLoading(false);
    };

    supabase.auth.getSession().then(({ data }) => {
      if (!receivedAuthEvent) applySession(data.session);
    }).catch(() => {
      if (!receivedAuthEvent) applySession(null);
    });

    // Listen for auth changes
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (event, session) => {
        receivedAuthEvent = true;
        applySession(session);
        if (event === 'PASSWORD_RECOVERY') {
          setIsPasswordRecovery(true);
        }
      },
    );

    return () => {
      active = false;
      subscription.unsubscribe();
      setAuthTokenGetter(() => null);
    };
  }, []);

  const signUp = useCallback(async (email: string, password: string, name?: string) => {
    const trimmedName = name?.trim();
    const displayName = trimmedName || email.split('@')[0];

    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: {
          name: displayName,
          user_name: displayName,
        },
      },
    });
    return { data, error };
  }, []);

  const signIn = useCallback(async (email: string, password: string) => {
    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });
    return { data, error };
  }, []);

  const signOut = useCallback(async () => {
    const { error } = await supabase.auth.signOut();
    if (!error) {
      setIsPasswordRecovery(false);
    }
    return { error };
  }, []);

  const resetPasswordForEmail = useCallback(async (email: string) => {
    const { data, error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/`,
    });
    return { data, error };
  }, []);

  const updatePassword = useCallback(async (password: string) => {
    const { data, error } = await supabase.auth.updateUser({ password });
    if (!error) {
      setIsPasswordRecovery(false);
    }
    return { data, error };
  }, []);

  const saveFavoriteStores = useCallback(async (stores: Retailer[]) => {
    const { error } = await supabase.auth.updateUser({ data: { favorite_stores: stores } });
    if (error) throw error;
  }, []);

  const value = useMemo(
    () => ({
      user,
      session,
      loading,
      isPasswordRecovery,
      signUp,
      signIn,
      signOut,
      resetPasswordForEmail,
      updatePassword,
      saveFavoriteStores,
    }),
    [user, session, loading, isPasswordRecovery, signUp, signIn, signOut, resetPasswordForEmail, updatePassword, saveFavoriteStores],
  );

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
