/**
 * A local stand-in for the parts of Supabase this app calls: anonymous sign-in, a few Data API
 * requests and row change messages. The SQL and its access rules are real (Postgres in memory).
 * For tests only: tokens are not signed, so never expose it.
 */
import { createServer, type IncomingMessage } from "node:http";
import { WebSocketServer, type WebSocket } from "ws";
import { createDb } from "../db.ts";

const b64 = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
const userOf = (token: string): string | null => {
  try { return JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString()).sub; } catch { return null; }
};

export async function startStandIn(port: number) {
  const { db, as, addUser } = await createDb();
  const listeners = new Map<WebSocket, { user: string | null; topic: string; joinRef: string }>();

  async function announce(groupId: string) {
    for (const [socket, { user, topic, joinRef }] of listeners) {
      const { rows } = await as(user, (tx) => tx.query<Record<string, unknown>>("select * from error_groups where id = $1", [groupId]));
      if (!rows[0]) continue; // Realtime also skips subscribers who may not read the row
      const columns = Object.keys(rows[0]).map((name) => ({ name, type: name === "people" ? "int4" : "text" }));
      socket.send(JSON.stringify([joinRef, null, topic, "postgres_changes", {
        ids: [1],
        data: { schema: "public", table: "error_groups", type: "UPDATE", commit_timestamp: new Date().toISOString(), columns, record: rows[0], old_record: {}, errors: null },
      }]));
    }
  }

  async function handle(request: IncomingMessage, body: any): Promise<unknown> {
    const url = new URL(request.url!, "http://local");
    const user = userOf(request.headers.authorization?.replace("Bearer ", "") ?? "");
    if (url.pathname === "/auth/v1/signup") {
      const id = await addUser();
      const now = Math.floor(Date.now() / 1000);
      const claims = { sub: id, role: "authenticated", is_anonymous: true, iat: now, exp: now + 3600 };
      return { access_token: `${b64({ alg: "none", typ: "JWT" })}.${b64(claims)}.x`, token_type: "bearer", expires_in: 3600, expires_at: now + 3600, refresh_token: "x", user: { id, aud: "authenticated", is_anonymous: true } };
    }
    const query = <T = any>(sql: string, args: unknown[] = []) => as(user, async (tx) => (await tx.query<T>(sql, args)).rows);
    const eq = (name: string) => url.searchParams.get(name)?.replace("eq.", "");
    switch (`${request.method} ${url.pathname.replace("/rest/v1/", "")}`) {
      case "POST rpc/create_room": return (await query("select create_room($1) as r", [body.p_title]))[0].r;
      case "POST rpc/join_room": return (await query("select join_room($1) as r", [body.p_code]))[0].r;
      case "POST rpc/submit_error": {
        const id = (await query("select submit_error($1, $2, $3) as r", [body.p_room, body.p_headline, body.p_raw]))[0].r;
        await announce(id);
        return id;
      }
      case "GET error_groups": return query("select id, headline, people, fix, created_at from error_groups where room_id = $1", [eq("room_id")]);
      case "GET reports": return query("select group_id, raw from reports");
      case "PATCH error_groups": {
        const changed = await query("update error_groups set fix = $1 where id = $2 returning id", [body.fix, eq("id")]);
        if (changed.length) await announce(changed[0].id);
        return changed;
      }
    }
    throw new Error(`Not covered by the stand-in: ${request.method} ${request.url}`);
  }

  const server = createServer(async (request, response) => {
    const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*, authorization, apikey, content-type, x-client-info, prefer, content-profile, accept-profile, x-supabase-api-version", "access-control-allow-methods": "*", "content-type": "application/json" };
    if (request.method === "OPTIONS") return void response.writeHead(204, headers).end();
    let text = "";
    for await (const chunk of request) text += chunk;
    try {
      const result = await handle(request, text ? JSON.parse(text) : {});
      response.writeHead(200, headers).end(JSON.stringify(result));
    } catch (error) {
      response.writeHead(400, headers).end(JSON.stringify({ message: (error as Error).message }));
    }
  });

  new WebSocketServer({ server }).on("connection", (socket) => {
    socket.on("close", () => listeners.delete(socket));
    socket.on("message", (data) => {
      const [joinRef, ref, topic, event, payload] = JSON.parse(data.toString());
      let reply: object = {};
      if (event === "phx_join") {
        const wanted = payload.config.postgres_changes ?? [];
        listeners.set(socket, { user: userOf(payload.access_token ?? ""), topic, joinRef });
        reply = { postgres_changes: wanted.map((change: object, index: number) => ({ id: index + 1, ...change })) };
      }
      if (event === "phx_leave") listeners.delete(socket);
      socket.send(JSON.stringify([joinRef, ref, topic, "phx_reply", { status: "ok", response: reply }]));
      if (event === "phx_join") socket.send(JSON.stringify([joinRef, null, topic, "system", { status: "ok", extension: "postgres_changes", channel: topic, message: "Subscribed to PostgreSQL" }]));
    });
  });

  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  return { db, close: async () => { server.closeAllConnections(); server.close(); await db.close(); } };
}
