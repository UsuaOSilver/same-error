/** Turns a pasted error into something safe to share and easy to match. Runs in the browser. */

const HIDDEN = "[hidden]";

const SECRETS: [RegExp, string][] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g, HIDDEN],
  [/\beyJ[\w-]+\.[\w-]+(\.[\w-]*)?/g, HIDDEN], // JSON web tokens, including old Supabase keys
  [/\b(?:sk|pk|rk)[-_][\w-]{16,}|\b(?:whsec|sb_secret|sb_publishable|gh[posu]|github_pat|npm|re)_[\w-]{16,}|\b(?:glpat|xox[abprs])-[\w-]{8,}/g, HIDDEN],
  [/\b(AKIA|ASIA)[A-Z0-9]{16}\b/g, HIDDEN],
  [/\bAIza[\w-]{30,}/g, HIDDEN],
  [/\b([a-z][a-z0-9+.-]{0,20}:\/\/)[^\s/@]{0,200}:[^\s/]{0,200}@/gi, `$1${HIDDEN}@`], // postgres://user:password@host
  [/\b(bearer|basic)\s+[\w.~+/=-]{8,}/gi, `$1 ${HIDDEN}`],
  [/([\w-]{0,40}(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key)["']?\s*[:=]\s*)("[^"\n]*"|'[^'\n]*'|[^\s,;&}]+)/gi, `$1${HIDDEN}`],
  [/[\w.+-]{1,64}@[\w-]{1,63}(?:\.[\w-]{1,63}){1,5}/g, "[email]"],
  [/([/\\](?:Users|home)[/\\])[^/\\\s:"']+/g, "$1[you]"],
];

/** Removes common secrets and personal details. A safety net, not a guarantee. */
export function redact(text: string): string {
  return SECRETS.reduce((out, [pattern, replacement]) => out.replace(pattern, replacement), text);
}

const ANSI = /\u001b\[[0-9;?]*[A-Za-z]/g;
const NAMED = /^\s*(?:uncaught\s+)?(?:\(in promise\)\s+)?(?:[\w$.]+\.)?[A-Z]\w*(?:Error|Exception)\b(?:\s*\[\w+\])?\s*:/;
const LOOSE = /\b(error|exception|failed|failure|cannot|can't|could not|denied|not found|refused|fatal|panic|invalid|undefined|missing)\b/i;
const FRAME = /^\s*(at\s|File "|\^|\||\d+\s*\|)/;

/** The one line that says what went wrong. */
function messageLine(text: string): string {
  const lines = text.split(/\r?\n/).filter((line) => line.trim());
  const candidates = lines.filter((line) => !FRAME.test(line));
  const named = candidates.filter((line) => NAMED.test(line));
  // Python prints the message last, after the traceback. JavaScript prints it first.
  if (named.length) return /^Traceback /m.test(text) ? named[named.length - 1] : named[0];
  return candidates.find((line) => LOOSE.test(line)) ?? candidates[0] ?? lines[0] ?? "";
}

/** Message with the parts that differ per machine removed, so the same error matches. */
export function headline(paste: string): string {
  return redact(messageLine(paste.replace(ANSI, "")))
    .replace(/^\s*\[?\d{4}-\d\d-\d\d[T ][\d:.,]+(?:Z|[+-]\d\d:?\d\d)?\]?\s*/, "") // timestamp
    .replace(/^\s*\[?\d\d:\d\d:\d\d(?:[.,]\d+)?\]?\s*/, "")
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "[id]")
    .replace(/\b0x[0-9a-f]{6,}\b/gi, "[address]")
    .replace(/[^\s"'`<>|()]+/g, (word) => // absolute path to a file: keep the file name
      /^(?:file:\/\/|[A-Za-z]:[\\/]|[\\/])/.test(word) ? word.match(/[^\\/]+\.\w[^\\/]*$/)?.[0] ?? word : word)
    .replace(/(\.\w{1,5}):\d+(?::\d+)?/g, "$1") // file.ts:12:3
    .replace(/\(?\bline \d+(?:,? col(?:umn)? \d+)?\)?/gi, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300)
    .trim();
}
