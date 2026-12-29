import { readFileSync } from "node:fs";
import { PGlite, type Transaction } from "@electric-sql/pglite";

/** Real Postgres in memory, with the few parts of Supabase that the migration expects. */
export async function createDb() {
  const db = new PGlite();
  await db.exec(`
    create role anon nologin; create role authenticated nologin;
    create schema auth; create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth, public to anon, authenticated;
    grant execute on function auth.uid() to anon, authenticated;
    create publication supabase_realtime;
    -- Older projects grant everything on new objects. The migration must undo that.
    alter default privileges in schema public grant all on tables to anon, authenticated;
    alter default privileges in schema public grant all on functions to anon, authenticated;`);
  await db.exec(readFileSync(new URL("../supabase/migrations/20261228000000_init.sql", import.meta.url), "utf8"));

  /** Runs queries the way the Data API does: as the visitor's role, with their user id. */
  const as = <T>(user: string | null, run: (tx: Transaction) => Promise<T>) =>
    db.transaction(async (tx) => {
      await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [user ?? ""]);
      await tx.exec(`set local role ${user ? "authenticated" : "anon"}`);
      return run(tx);
    });
  const addUser = async () =>
    (await db.query<{ id: string }>("insert into auth.users values (gen_random_uuid()) returning id")).rows[0].id;
  return { db, as, addUser };
}
