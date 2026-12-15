import { AuthClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
export const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error('Missing Supabase environment variables');
}

// The browser uses Express for data. Load only Auth at startup and preserve
// the storage key used by SupabaseClient so existing sessions remain valid.
export const projectUrl = new URL(supabaseUrl.endsWith('/') ? supabaseUrl : supabaseUrl + '/');
export const supabase = {
  auth: new AuthClient({
    url: new URL('auth/v1', projectUrl).href,
    headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${supabaseAnonKey}` },
    storageKey: `sb-${projectUrl.hostname.split('.')[0]}-auth-token`,
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
    flowType: 'implicit',
  }),
};

export default supabase;
