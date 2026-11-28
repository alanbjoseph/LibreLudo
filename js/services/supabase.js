export const SUPABASE_URL = 'https://bffhntazumhiujbclylt.supabase.co';
export const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_R6zkBgFeEnzG1BVs3q4HtQ_nbikILs_';

const SUPABASE_CDN_URL = 'https://esm.sh/@supabase/supabase-js@2';
const DISPLAY_NAME_KEY = 'ludo_display_name_v1';

let sdkPromise = null;
let clientInstance = null;
let sessionInFlight = null;

async function loadSupabaseSdk() {
  if (!sdkPromise) {
    sdkPromise = import(SUPABASE_CDN_URL);
  }
  return sdkPromise;
}

/**
 * Return the singleton Supabase browser client, dynamically importing the ESM SDK on first online use
 * so offline Pass & Play works without external network dependencies.
 */
export async function getSupabaseClient() {
  if (!clientInstance) {
    const { createClient } = await loadSupabaseSdk();
    clientInstance = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
      },
    });
  }
  return clientInstance;
}

/**
 * Read the saved player display name from localStorage.
 * @returns {string}
 */
export function getSavedDisplayName() {
  try {
    return localStorage.getItem(DISPLAY_NAME_KEY) || '';
  } catch {
    return '';
  }
}

/**
 * Persist the player display name locally for convenience across rooms.
 * @param {string} name
 */
export function saveDisplayName(name) {
  try {
    const cleaned = String(name || '').trim().slice(0, 20);
    if (cleaned) {
      localStorage.setItem(DISPLAY_NAME_KEY, cleaned);
    }
  } catch {
    // Ignore storage errors in private mode.
  }
}

/**
 * Ensure the browser has an active Supabase anonymous (or existing) session.
 * Deduplicates concurrent calls so only one anonymous user is created per browser.
 */
export async function ensureAnonymousSession() {
  const supabase = await getSupabaseClient();
  const { data: existingData, error: sessionErr } = await supabase.auth.getSession();
  if (!sessionErr && existingData?.session?.user) {
    return existingData.session;
  }

  if (!sessionInFlight) {
    sessionInFlight = (async () => {
      const { data, error } = await supabase.auth.signInAnonymously();
      if (error || !data?.session?.user) {
        const hint =
          error?.message?.toLowerCase().includes('anonymous')
            ? ' Please verify "Allow anonymous sign-ins" is enabled in Supabase Authentication settings.'
            : '';
        throw new Error(`${error?.message || 'Failed to sign in anonymously.'}${hint}`);
      }
      return data.session;
    })().finally(() => {
      sessionInFlight = null;
    });
  }

  return sessionInFlight;
}

async function extractFunctionErrorMessage(error) {
  try {
    if (error?.context && typeof error.context.json === 'function') {
      const body = await error.context.json();
      if (body?.error) return body.error;
    }
  } catch {
    // Ignore non-JSON error responses.
  }
  return error?.message || 'Multiplayer request failed.';
}

/**
 * Invoke the authoritative `game-action` Supabase Edge Function with an active user JWT.
 * @param {string} action
 * @param {Record<string, unknown>=} payload
 */
export async function invokeGameAction(action, payload = {}) {
  const session = await ensureAnonymousSession();
  const supabase = await getSupabaseClient();

  const { data, error } = await supabase.functions.invoke('game-action', {
    body: { action, ...payload },
    headers: {
      Authorization: `Bearer ${session.access_token}`,
    },
  });

  if (error) {
    const message = await extractFunctionErrorMessage(error);
    const wrapped = new Error(message);
    wrapped.raw = error;
    throw wrapped;
  }

  if (data?.error) {
    throw new Error(data.error);
  }

  return data;
}
