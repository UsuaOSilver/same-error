/** Whole workshop in real browsers: npm run test:browser */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { chromium, type Page } from "playwright";
import { startStandIn } from "./stand-in.ts";

const API = 54390, WEB = 54391, base = `http://127.0.0.1:${WEB}`;
const env = { ...process.env, NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${API}`, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test", NEXT_TELEMETRY_DISABLED: "1", NEXT_DIST_DIR: ".next/test" };
const next = "node_modules/next/dist/bin/next";
const build = spawnSync(process.execPath, [next, "build"], { env, encoding: "utf8" });
if (build.status) { console.error(build.stdout, build.stderr); process.exit(1); }

const [api, browser] = await Promise.all([startStandIn(API), chromium.launch()]);
const web = spawn(process.execPath, [next, "start", "-H", "127.0.0.1", "-p", String(WEB)], { env, stdio: "ignore" });
mkdirSync("test-results", { recursive: true });
const step = (name: string) => console.log("ok -", name);

try {
  for (let i = 0; i < 60 && !(await fetch(base).then((r) => r.ok, () => false)); i++) await new Promise((r) => setTimeout(r, 250));
  const problems: string[] = [];
  const visitor = async (width = 1100): Promise<Page> => {
    const page = await (await browser.newContext({ viewport: { width, height: 800 } })).newPage(); // own storage: a different person
    page.on("pageerror", (error) => problems.push(error.message));
    page.on("console", (message) => message.type() === "error" && problems.push(message.text()));
    page.setDefaultTimeout(10_000);
    return page;
  };

  const host = await visitor();
  await host.goto(base);
  await host.screenshot({ path: "test-results/home.png" });
  await host.getByLabel("Running a workshop?").fill("Build a chat app with Supabase");
  await host.getByRole("button", { name: "Create" }).click();
  await host.getByText("No errors yet. Share the code").waitFor();
  const code = await host.locator("header .code").innerText();
  step("host creates a workshop and gets a code");

  const people = await Promise.all([visitor(), visitor(), visitor(375)]);
  await Promise.all(people.map(async (page) => {
    await page.goto(base);
    await page.getByLabel("Workshop code").fill(code.toLowerCase());
    await page.getByRole("button", { name: "Join" }).click();
    await page.getByText("Live", { exact: true }).waitFor();
  }));
  await host.getByText("Live", { exact: true }).waitFor();
  step("three people join from their own browsers");

  const folders = ["/Users/linh/chat/src/db.js", "/home/sam/projects/chat/db.js", "C:\\Users\\Ana\\chat\\db.js"];
  for (const [i, page] of people.entries()) {
    await page.getByLabel("Paste your error").fill(`Error: Cannot find module '${folders[i]}'\n    at load (${folders[i]}:${i + 3}:9)\nDB_PASSWORD=hunter${i}`);
    if (i === 0) await page.screenshot({ path: "test-results/paste.png" });
    await page.getByRole("button", { name: "Post error" }).click();
    await page.getByText(i ? `You and ${i} other` : "Only you have this so far").waitFor();
  }
  await people[0].getByText("You and 2 others have this").waitFor();
  await host.locator(".count", { hasText: "3 people" }).waitFor();
  assert.equal(await host.locator(".group").count(), 1);
  step("three different pastes become one error, counted live on every screen");

  await host.getByLabel("Fix", { exact: true }).fill("Create db.js next to index.js:\nnpm run setup");
  await host.getByRole("button", { name: "Send to 3 people" }).click();
  for (const page of people) await page.getByText("Create db.js next to index.js").waitFor();
  await host.getByRole("button", { name: "Sent" }).waitFor();
  step("one fix reaches all three without a reload");

  await people[1].getByText("Full pastes you can open (1)").click();
  const raw = await people[1].locator("pre").allInnerTexts();
  assert.equal(raw.length, 1);
  assert.ok(raw[0].includes("projects/chat") && !raw[0].includes("sam") && !raw[0].includes("hunter1"), raw[0]);
  assert.equal(await host.locator("details").count(), 0);
  step("each person opens only their own paste, with name and password hidden");

  const late = await visitor();
  await late.goto(`${base}/r/${code}`);
  await late.getByText("Create db.js next to index.js").waitFor();
  step("a latecomer with the link sees the fix");

  await late.goto(`${base}/r/ZZZZZZ`);
  await late.getByText("No workshop has the code ZZZZZZ").waitFor();
  step("a wrong code says so");

  await people[2].getByLabel("Paste your error").fill("TypeError: Failed to fetch");
  await people[2].getByRole("button", { name: "Post error" }).click();
  await host.locator(".group").nth(1).waitFor();
  await host.screenshot({ path: "test-results/host.png", fullPage: true });
  await people[1].screenshot({ path: "test-results/attendee.png", fullPage: true });
  await people[2].screenshot({ path: "test-results/phone.png", fullPage: true });
  assert.ok(await people[2].evaluate(() => document.documentElement.scrollWidth <= innerWidth), "phone view does not scroll sideways");
  assert.deepEqual(problems, []);
  step("no browser errors, phone layout fits");

  // The video's experiment: without the rule, everyone's paste is readable.
  await api.db.exec("alter table public.reports disable row level security");
  await people[1].reload();
  await people[1].getByText("Full pastes you can open (3)").waitFor();
  await api.db.exec("alter table public.reports enable row level security");
  await people[1].reload();
  await people[1].getByText("Full pastes you can open (1)").waitFor();
  step("turning the rule off exposes all pastes; turning it on hides them again");
} finally {
  web.kill();
  await browser.close();
  await api.close();
}
