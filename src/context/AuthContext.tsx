import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase, type Profile } from '@/lib/supabase';
import { formatNgoAddress, isScrapShop } from '@/lib/ngoCategories';

type AuthContextType = {
  session: Session | null;
  profile: Profile | null;
  loading: boolean;
  authError: string | null;
  clearAuthError: () => void;
  signIn: (email: string, password: string) => Promise<{ error: string | null }>;
  signUp: (
    email: string,
    password: string,
    fullName: string,
    role: Profile['role'],
    age?: number,
    categories?: string[],
    address?: string,
    phone?: string
  ) => Promise<{ error: string | null }>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
};

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);

  const clearAuthError = () => setAuthError(null);

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session);
      if (session) {
        loadProfile(session.user.id);
      } else {
        setLoading(false);
      }
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setSession(session);
      if (session) {
        (async () => {
          await loadProfile(session.user.id);
        })();
      } else {
        setProfile(null);
        setLoading(false);
      }
    });

    return () => subscription.unsubscribe();
  }, []);

  async function isUserDeletedByAdmin(userId: string): Promise<boolean> {
    const { data } = await supabase
      .from('areas')
      .select('id')
      .eq('city', '__DELETED_USER__')
      .eq('name', userId)
      .maybeSingle();
    return Boolean(data);
  }

  async function loadProfile(userId: string) {
    const deleted = await isUserDeletedByAdmin(userId);
    if (deleted) {
      await supabase.auth.signOut();
      setSession(null);
      setProfile(null);
      setAuthError('This account has been deleted by the administrator. Please use a different email or ask Admin to restore it.');
      setLoading(false);
      return;
    }

    const { data, error } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', userId)
      .maybeSingle();

    let userProfile = data as Profile | null;

    if (error || !userProfile) {
      // Profile might not exist yet (trigger hasn't fired). Retry once.
      await new Promise((r) => setTimeout(r, 600));
      const { data: retry } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', userId)
        .maybeSingle();
      userProfile = retry as Profile | null;
    }

    if (userProfile) {
      // Sync address/phone and email from auth session/metadata if profile has them blank
      const { data: sessionData } = await supabase.auth.getSession();
      const authUser = sessionData.session?.user;
      const meta = authUser?.user_metadata;
      const authEmail = authUser?.email;
      const updates: Partial<Profile> = {};

      if (meta && (!userProfile.address || userProfile.address === '') && meta.address) {
        updates.address = meta.address;
        userProfile.address = meta.address;
        if (meta.phone) {
          updates.phone = meta.phone;
          userProfile.phone = meta.phone;
        }
      }
      if (authEmail && (!userProfile.avatar_url || !userProfile.avatar_url.startsWith('email:'))) {
        updates.avatar_url = `email:${authEmail}`;
        userProfile.avatar_url = `email:${authEmail}`;
      }

      if (Object.keys(updates).length > 0) {
        await supabase.from('profiles').update(updates).eq('id', userId);
      }
    }

    setProfile(userProfile);
    setLoading(false);
  }

  async function signIn(email: string, password: string) {
    setAuthError(null);
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) return { error: error.message };
    if (data.user) {
      const deleted = await isUserDeletedByAdmin(data.user.id);
      if (deleted) {
        const msg = 'This account has been deleted by the administrator. Please use a different email or ask Admin to restore it.';
        await supabase.auth.signOut();
        setSession(null);
        setProfile(null);
        setAuthError(msg);
        return { error: msg };
      }
    }
    return { error: null };
  }

  async function signUp(
    email: string,
    password: string,
    fullName: string,
    role: Profile['role'],
    age?: number,
    categories?: string[],
    address?: string,
    phone?: string
  ) {
    const formattedAddress =
      role === 'ngo' && address && isScrapShop(address)
        ? address
        : role === 'ngo' && categories && categories.length > 0
          ? formatNgoAddress(categories, address || '')
          : (address || '');

    const { data: signUpData, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: {
          full_name: fullName,
          role,
          age: age?.toString(),
          categories: categories ?? [],
          address: formattedAddress,
          phone: phone || '',
        },
      },
    });

    if (error) return { error: error.message };

    if (signUpData.user) {
      try {
        await supabase
          .from('profiles')
          .update({
            address: formattedAddress,
            phone: phone || '',
            avatar_url: `email:${email}`,
          })
          .eq('id', signUpData.user.id);
      } catch (err) {
        console.warn('Initial profile update error:', err);
      }
    }

    return { error: null };
  }

  async function signOut() {
    try {
      await supabase.auth.signOut();
    } catch (err) {
      console.error('SignOut error:', err);
    } finally {
      setSession(null);
      setProfile(null);
    }
  }

  async function refreshProfile() {
    if (session) {
      await loadProfile(session.user.id);
    }
  }

  return (
    <AuthContext.Provider value={{ session, profile, loading, authError, clearAuthError, signIn, signUp, signOut, refreshProfile }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
