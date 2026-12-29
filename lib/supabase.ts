import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

export type Room = { id: string; code: string; title: string; is_host: boolean };
export type ErrorGroup = { id: string; headline: string; people: number; fix: string | null; created_at: string };
export type Report = { group_id: string; raw: string };

let client: SupabaseClient | undefined;
let signingIn: Promise<SupabaseClient> | undefined;

/** Client with a session. First-time visitors get an anonymous user, kept in this browser. */
export function connect(): Promise<SupabaseClient> {
  signingIn ??= (async () => {
    if (!url || !key) throw new Error("Add your Supabase URL and publishable key to .env.local, then restart the app.");
    client ??= createClient(url, key);
    const { data, error } = await client.auth.getSession();
    if (error) throw error;
    if (!data.session) {
      const { error: signInError } = await client.auth.signInAnonymously();
      if (signInError) throw signInError;
    }
    return client;
  })().catch((error) => {
    signingIn = undefined; // let the visitor try again
    throw error;
  });
  return signingIn;
}

export function readable(error: unknown): string {
  const { message, code } = (error ?? {}) as { message?: string; code?: string };
  if (code === "over_request_rate_limit") return "Too many people joined from this network at once. Wait a minute and try again.";
  if (code === "anonymous_provider_disabled") return "Turn on anonymous sign-ins in Supabase: Authentication, Sign In / Providers.";
  if (code === "PGRST202") return "The database is not set up yet. Run the SQL file in supabase/migrations.";
  return message || "Something went wrong. Try again.";
}
