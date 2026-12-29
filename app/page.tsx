"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { connect, readable } from "../lib/supabase";

export default function Home() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");

  function join(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = String(new FormData(event.currentTarget).get("code")).trim().toUpperCase();
    if (code) router.push(`/r/${encodeURIComponent(code)}`);
  }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const title = String(new FormData(event.currentTarget).get("title")).trim();
    if (!title) return;
    setBusy(true);
    setProblem("");
    try {
      const supabase = await connect();
      const { data, error } = await supabase.rpc("create_room", { p_title: title });
      if (error) throw error;
      router.push(`/r/${data}`);
    } catch (error) {
      setProblem(readable(error));
      setBusy(false);
    }
  }

  return (
    <main className="home">
      <h1>Same Error</h1>
      <p className="lead">Someone else in this workshop probably has your error too. Paste it, and you both get the fix.</p>
      <form onSubmit={join}>
        <label htmlFor="code">Workshop code</label>
        <div className="row">
          <input id="code" name="code" className="code" maxLength={6} autoComplete="off" autoCapitalize="characters" spellCheck={false} required />
          <button>Join</button>
        </div>
      </form>
      <form onSubmit={create}>
        <label htmlFor="title">Running a workshop? Name it to get a code</label>
        <div className="row">
          <input id="title" name="title" maxLength={80} autoComplete="off" required />
          <button className="quiet" disabled={busy}>{busy ? "Creating…" : "Create"}</button>
        </div>
      </form>
      {problem && <p className="problem" role="alert">{problem}</p>}
    </main>
  );
}
