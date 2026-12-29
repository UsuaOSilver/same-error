"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { headline, redact } from "../../../lib/errors";
import { connect, readable, type ErrorGroup, type Report, type Room } from "../../../lib/supabase";

const MAX_PASTE = 10_000;

export default function Board({ code }: { code: string }) {
  const [room, setRoom] = useState<Room | null>();
  const [groups, setGroups] = useState<ErrorGroup[]>([]);
  const [reports, setReports] = useState<Report[]>([]);
  const [live, setLive] = useState(false);
  const [problem, setProblem] = useState("");

  const load = useCallback(async (roomId: string) => {
    const supabase = await connect();
    const [groupResult, reportResult] = await Promise.all([
      supabase.from("error_groups").select("id, headline, people, fix, created_at").eq("room_id", roomId),
      // No "only mine" filter here on purpose: the database rule on `reports` is what keeps pastes private.
      supabase.from("reports").select("group_id, raw"),
    ]);
    if (groupResult.error) throw groupResult.error;
    if (reportResult.error) throw reportResult.error;
    setGroups(groupResult.data);
    setReports(reportResult.data);
  }, []);

  useEffect(() => {
    let stopped = false;
    let leave = () => {};
    (async () => {
      const supabase = await connect();
      const { data, error } = await supabase.rpc("join_room", { p_code: code });
      if (error) throw error;
      if (stopped) return;
      setRoom(data);
      if (!data) return;
      await load(data.id);
      if (stopped) return;
      const channel = supabase
        .channel(`room:${data.id}`)
        .on("postgres_changes", { event: "*", schema: "public", table: "error_groups", filter: `room_id=eq.${data.id}` }, ({ new: row }) => {
          const changed = row as ErrorGroup;
          if (changed.id) setGroups((all) => [...all.filter((group) => group.id !== changed.id), changed]);
        })
        .subscribe((status) => {
          if (stopped) return;
          setLive(status === "SUBSCRIBED");
          // Catch up on anything that changed before the first connection or during a dropped one.
          if (status === "SUBSCRIBED") load(data.id).catch((e) => setProblem(readable(e)));
        });
      leave = () => void supabase.removeChannel(channel);
    })().catch((error) => { if (!stopped) setProblem(readable(error)); });
    return () => { stopped = true; leave(); };
  }, [code, load]);

  const sorted = useMemo(
    () => [...groups].sort((a, b) => b.people - a.people || a.created_at.localeCompare(b.created_at)),
    [groups],
  );

  if (room === null) return (
    <main className="home">
      <h1>No workshop has the code {code}</h1>
      <p className="lead">Check the code with your host. <Link href="/">Enter it again</Link></p>
    </main>
  );
  if (!room) return <main className="home"><p className="lead" role="status">{problem || "Joining…"}</p></main>;

  return (
    <main className="board">
      <header>
        <h1>{room.title}</h1>
        <p>Code <strong className="code">{room.code}</strong> <span role="status">{live ? "Live" : "Connecting…"}</span></p>
      </header>
      {problem && <p className="problem" role="alert">{problem}</p>}
      {!room.is_host && <PasteForm room={room} onDone={() => load(room.id)} />}
      {room.is_host && sorted.length > 0 && <CopySummary title={room.title} groups={sorted} />}
      {sorted.length === 0 && <p className="lead">{room.is_host ? "No errors yet. Share the code with the room." : "No errors yet. Be the first."}</p>}
      <ol className="groups">
        {sorted.map((group) => (
          <Group key={group.id} group={group} isHost={room.is_host}
            pastes={reports.filter((report) => report.group_id === group.id)} onSaved={() => load(room.id)} />
        ))}
      </ol>
    </main>
  );
}

function PasteForm({ room, onDone }: { room: Room; onDone: () => Promise<void> }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const paste = text.slice(0, MAX_PASTE);
  const shared = useMemo(() => headline(paste), [paste]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!shared) return;
    setBusy(true);
    setProblem("");
    try {
      const supabase = await connect();
      const { error } = await supabase.rpc("submit_error", {
        p_room: room.id, p_headline: shared, p_raw: redact(paste).slice(0, MAX_PASTE),
      });
      if (error) throw error;
      setText("");
      await onDone();
    } catch (error) {
      setProblem(readable(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="paste" onSubmit={submit}>
      <label htmlFor="paste">Paste your error</label>
      <textarea id="paste" rows={5} value={text} onChange={(event) => setText(event.target.value)} spellCheck={false} required />
      {shared && <p className="preview">The room will see: <code>{shared}</code></p>}
      <div className="row">
        <button disabled={busy || !shared}>{busy ? "Posting…" : "Post error"}</button>
        <small>Common secrets are hidden, but check before you post. Only you can open your full paste.</small>
      </div>
      {problem && <p className="problem" role="alert">{problem}</p>}
    </form>
  );
}

function Group({ group, isHost, pastes, onSaved }: { group: ErrorGroup; isHost: boolean; pastes: Report[]; onSaved: () => Promise<void> }) {
  const mine = pastes.length > 0;
  const others = group.people - 1;
  return (
    <li className={mine ? "group mine" : "group"}>
      <p className="count"><strong>{group.people}</strong> {group.people === 1 ? "person" : "people"}</p>
      <div>
        <h2><code>{group.headline}</code></h2>
        {mine && !isHost && <p className="you">{others > 0 ? `You and ${others} other${others === 1 ? "" : "s"} have this` : "Only you have this so far"}</p>}
        {isHost ? <FixForm key={group.fix ?? ""} group={group} onSaved={onSaved} />
          : group.fix ? <div className="fix"><h3>Fix</h3><p>{group.fix}</p></div>
          : <p className="waiting">No fix yet</p>}
        {mine && (
          <details>
            <summary>Full pastes you can open ({pastes.length})</summary>
            {pastes.map((paste, index) => <pre key={index}>{paste.raw}</pre>)}
          </details>
        )}
      </div>
    </li>
  );
}

function FixForm({ group, onSaved }: { group: ErrorGroup; onSaved: () => Promise<void> }) {
  const [text, setText] = useState(group.fix ?? "");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const unchanged = text.trim() === (group.fix ?? "");

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setProblem("");
    try {
      const supabase = await connect();
      const { data, error } = await supabase.from("error_groups").update({ fix: text.trim() || null }).eq("id", group.id).select("id");
      if (error) throw error;
      if (!data.length) throw new Error("Only the host can write the fix."); // the rule matched no rows
      await onSaved();
    } catch (error) {
      setProblem(readable(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save}>
      <label htmlFor={`fix-${group.id}`}>Fix</label>
      <textarea id={`fix-${group.id}`} rows={2} maxLength={4000} value={text} onChange={(event) => setText(event.target.value)} />
      <button disabled={busy || unchanged}>{busy ? "Sending…" : unchanged && group.fix ? "Sent" : `Send to ${group.people} ${group.people === 1 ? "person" : "people"}`}</button>
      {problem && <p className="problem" role="alert">{problem}</p>}
    </form>
  );
}

function CopySummary({ title, groups }: { title: string; groups: ErrorGroup[] }) {
  const [label, setLabel] = useState("Copy summary");
  async function copy() {
    const lines = groups.map((group) => `- ${group.people} × \`${group.headline}\`${group.fix ? `\n  Fix: ${group.fix.replace(/\n/g, "\n  ")}` : ""}`);
    try {
      await navigator.clipboard.writeText(`# ${title}: errors, most common first\n\n${lines.join("\n")}\n`);
      setLabel("Copied");
    } catch {
      setLabel("Could not copy");
    }
    setTimeout(() => setLabel("Copy summary"), 2000);
  }
  return <button className="quiet" onClick={copy}>{label}</button>;
}
