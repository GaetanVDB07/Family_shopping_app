import { RealtimeClient } from '@supabase/supabase-js';
import supabase, { projectUrl, supabaseAnonKey } from './supabase';

const endpoint = new URL('realtime/v1', projectUrl);
endpoint.protocol = endpoint.protocol === 'https:' ? 'wss:' : 'ws:';

const realtime = new RealtimeClient(endpoint.href, {
  params: { apikey: supabaseAnonKey },
  accessToken: async () => (await supabase.auth.getSession()).data.session?.access_token ?? null,
});

export default realtime;
