import assert from "node:assert/strict";
import { test } from "node:test";
import { headline, redact } from "../lib/errors.ts";

const same = (name: string, expected: string, ...pastes: string[]) =>
  test(name, () => { for (const paste of pastes) assert.equal(headline(paste), expected); });

same("node: different folders, line numbers and systems", "Error: Cannot find module 'db.js'",
  "node:internal/modules/cjs/loader:1228\n  throw err;\n  ^\n\nError: Cannot find module '/Users/linh/app/src/db.js'\n    at Module._resolveFilename (node:internal:1225:15)",
  "Error: Cannot find module '/home/sam/work/db.js'\n    at x (/home/sam/work/index.js:3:1)",
  "\u001b[31mError: Cannot find module 'C:\\Users\\Ana\\app\\db.js'\u001b[39m");

same("python: the message is the last line of the traceback", "ModuleNotFoundError: No module named 'supabase'",
  "Traceback (most recent call last):\n  File \"/home/a/main.py\", line 1, in <module>\n    import supabase\nModuleNotFoundError: No module named 'supabase'",
  "Traceback (most recent call last):\n  File \"C:\\x\\app.py\", line 9, in <module>\n    import supabase\nModuleNotFoundError: No module named 'supabase'\n");

same("browser: uncaught promise with a location", "Uncaught (in promise) TypeError: Failed to fetch",
  "Uncaught (in promise) TypeError: Failed to fetch\n    at load (app.js:10:5)");

same("no named error: first line that sounds like one", "npm error code ERESOLVE",
  "> app@1.0.0 dev\n\nnpm error code ERESOLVE\nnpm error ERESOLVE could not resolve");

same("timestamps", "ERROR: relation \"todos\" does not exist",
  "2026-12-28 18:01:22.123 ERROR: relation \"todos\" does not exist",
  "[18:09:01] ERROR: relation \"todos\" does not exist");

test("details that change the meaning stay", () => {
  assert.notEqual(headline("Error: Cannot find module 'react'"), headline("Error: Cannot find module 'next'"));
  assert.notEqual(headline("Error: listen EADDRINUSE :::3000"), headline("Error: listen EADDRINUSE :::5432"));
  assert.equal(headline("Error: GET https://api.example.com/v1/todos failed"), "Error: GET https://api.example.com/v1/todos failed");
  assert.equal(headline("Module not found: Can't resolve './lib/db.ts'"), "Module not found: Can't resolve './lib/db.ts'");
  assert.equal(headline("Module not found: Can't resolve '@/lib/db.ts'"), "Module not found: Can't resolve '@/lib/db.ts'");
});

test("ordinary words are not mistaken for secrets", () => {
  for (const text of ["Too many re-renders-component", "npm_config_registry is unset", "sk-learn missing"]) assert.equal(redact(text), text);
});

test("empty and huge pastes", () => {
  assert.equal(headline(""), "");
  assert.equal(headline("  \n "), "");
  assert.ok(headline("Error: " + "x".repeat(5000)).length <= 300);
  const start = Date.now();
  headline("/a".repeat(5000)); redact("a.".repeat(5000)); redact("a-".repeat(5000)); headline("token".repeat(2000));
  assert.ok(Date.now() - start < 1000, "patterns stay fast on odd input");
});

test("secrets are hidden", () => {
  const secrets = [
    ["postgres://admin:hunter2@db.example.com:5432/app", "hunter2"],
    ["postgres://admin:p@ss@db.example.com/app", "p@ss"],
    ["SUPABASE_SERVICE_ROLE_KEY=eyJhbGciOi.eyJpc3MiOi.c2lnbmF0dXJl", "c2lnbmF0dXJl"],
    ["key sb_secret_abcdEFGH12345678", "abcdEFGH"],
    ["ghp_abcdefghijklmnopqrstuvwxyz0123456789", "ghijkl"],
    ["OPENAI_API_KEY='sk-proj-abcdefgh12345678'", "abcdefgh"],
    ["Authorization: Bearer abcdef0123456789", "abcdef0123"],
    ['{"password": "correct horse battery"}', "horse"],
    ["DB_PASSWORD=hunter2 npm start", "hunter2"],
    ["AWS AKIAIOSFODNN7EXAMPLE", "IOSFODNN"],
    ["sent to linh.tran@example.com", "linh.tran"],
    ["at /Users/linh/app.js", "linh"],
    ["-----BEGIN RSA PRIVATE KEY-----\nMIIEow\n-----END RSA PRIVATE KEY-----", "MIIEow"],
  ];
  for (const [text, secret] of secrets) assert.ok(!redact(text).includes(secret), `${text} -> ${redact(text)}`);
  assert.ok(!headline("Error: connect failed postgres://u:hunter2@db/x").includes("hunter2"));
});
