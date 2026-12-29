import assert from "node:assert/strict";
import { before, test } from "node:test";
import { createDb } from "./db.ts";

type Room = { id: string; code: string; title: string; is_host: boolean };
let t: Awaited<ReturnType<typeof createDb>>;
let host: string, ana: string, ben: string, outsider: string, room: Room;

const one = async <T>(user: string | null, sql: string, args: unknown[] = []) =>
  t.as(user, async (tx) => Object.values((await tx.query<Record<string, unknown>>(sql, args)).rows[0] ?? {})[0] as T);
const rows = async (user: string | null, sql: string, args: unknown[] = []) =>
  t.as(user, async (tx) => (await tx.query<Record<string, any>>(sql, args)).rows);
const submit = (user: string, headline: string, raw = headline) =>
  one<string>(user, "select submit_error($1, $2, $3)", [room.id, headline, raw]);

before(async () => {
  t = await createDb();
  [host, ana, ben, outsider] = [await t.addUser(), await t.addUser(), await t.addUser(), await t.addUser()];
  const code = await one<string>(host, "select create_room('Intro to Postgres')");
  assert.match(code, /^[A-HJ-KMNP-Z2-9]{6}$/);
  room = await one<Room>(host, "select join_room($1)", [code]);
  assert.equal(room.is_host, true);
  for (const user of [ana, ben]) {
    const joined = await one<Room>(user, "select join_room($1)", [` ${code.toLowerCase()} `]);
    assert.deepEqual([joined.id, joined.is_host], [room.id, false]);
  }
});

test("the same error from two people is one group with two people", async () => {
  const a = await submit(ana, "Error: Cannot find module 'db.js'", "ana's full paste");
  const b = await submit(ben, "error: cannot find module 'db.js'", "ben's full paste");
  await submit(ana, "Error: Cannot find module 'db.js'", "ana's full paste, again");
  assert.equal(a, b);
  assert.deepEqual(await rows(ana, "select people from error_groups where id = $1", [a]), [{ people: 2 }]);
});

test("a full paste is visible only to its author, not even to the host", async () => {
  assert.deepEqual((await rows(ana, "select raw from reports")).map((r) => r.raw), ["ana's full paste, again"]);
  assert.deepEqual((await rows(ben, "select raw from reports")).map((r) => r.raw), ["ben's full paste"]);
  assert.deepEqual(await rows(host, "select raw from reports"), []);
});

test("only the host can write a fix, and only the fix", async () => {
  const id = await submit(ana, "TypeError: Failed to fetch");
  assert.deepEqual(await rows(ana, "update error_groups set fix = 'nope' where id = $1 returning id", [id]), []);
  assert.equal((await rows(host, "update error_groups set fix = 'Start the server' where id = $1 returning id", [id])).length, 1);
  assert.deepEqual(await rows(ben, "select fix from error_groups where id = $1", [id]), [{ fix: "Start the server" }]);
  await assert.rejects(rows(host, "update error_groups set people = 99 where id = $1", [id]), /permission denied/);
});

test("people outside the room see nothing and cannot post", async () => {
  assert.deepEqual(await rows(outsider, "select * from error_groups"), []);
  assert.equal(await one(outsider, "select join_room('ZZZZZZ')"), null);
  await assert.rejects(submit(outsider, "Error: hi"), /Join the workshop first/);
});

test("a host has no power in someone else's room", async () => {
  await one(outsider, "select create_room('Other')");
  const id = await submit(ana, "Error: other host");
  assert.deepEqual(await rows(outsider, "update error_groups set fix = 'x' where id = $1 returning id", [id]), []);
});

test("tables cannot be written around the functions", async () => {
  for (const sql of [
    `insert into error_groups (room_id, headline) values ('${room.id}', 'x')`,
    "delete from error_groups", "delete from reports", "select * from rooms", "select * from members",
    `insert into members values ('${room.id}', '${ana}')`,
  ]) await assert.rejects(rows(ana, sql), /permission denied/, sql);
});

test("visitors who have not signed in get nothing", async () => {
  for (const sql of ["select * from error_groups", "select * from reports", "select create_room('x')",
    `select join_room('${room.code}')`]) await assert.rejects(rows(null, sql), /permission denied/, sql);
});

test("empty and oversized input is refused", async () => {
  await assert.rejects(submit(ana, "   "), /check constraint/);
  await assert.rejects(submit(ana, "Error: big", "x".repeat(10001)), /check constraint/);
  await assert.rejects(one(ana, "select create_room('  ')"), /check constraint/);
});
