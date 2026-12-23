// This fork merges from one whose defaults were Russian and pointed at its author's domain.
// A merge that brings either back should fail here, not on a phone's lock screen.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { APP_NAME } from "../../functions/api/_auth.js";
import { lockscreenSafePushPayload } from "../../functions/api/_notification_policy.js";
import { sendSignInCodeEmail } from "../../functions/api/_email.js";

const root = new URL("../../", import.meta.url);
const cyrillic = /[\u0400-\u04FF]/;

test("push fallbacks are English", () => {
  assert.doesNotMatch(readFileSync(new URL("sw.js", root), "utf8"), cyrillic);
  assert.doesNotMatch(readFileSync(new URL("functions/api/push-test.js", root), "utf8"), cyrillic);
  const safe = lockscreenSafePushPayload({ title: "private", body: "private", actions: [{ action: "a", url: "/", title: "private" }] });
  assert.deepEqual([safe.title, safe.body, safe.actions[0].title], ["New notification", "Tap to view.", "Open"]);
});

test("email is English unless EMAIL_LOCALE=ru", async () => {
  const originalFetch = globalThis.fetch;
  let sent;
  globalThis.fetch = async (_url, init) => {
    sent = JSON.parse(init.body);
    return new Response(JSON.stringify({ id: "x" }), { status: 200 });
  };
  try {
    await sendSignInCodeEmail({ RESEND_API_KEY: "test" }, { to: "person@example.test", code: "123456" });
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.doesNotMatch(JSON.stringify(sent), cyrillic);
});

test("the app has one language", () => {
  const locale = readFileSync(new URL("web/src/lib/locale.tsx", root), "utf8");
  assert.match(locale, /function detectLocale\(\): Locale \{\s*return "en";\s*\}/);
  assert.match(readFileSync(new URL("web/src/components/LocalePicker.tsx", root), "utf8"), /return null;/);
  assert.match(readFileSync(new URL("static-locale.js", root), "utf8"), /const TRANSLATION_ENABLED = false;\s*if \(!TRANSLATION_ENABLED\) return;/);
});

test("nothing we run points at the other fork's server", () => {
  assert.equal(APP_NAME, "sexualsync.io");
  const files = execFileSync("git", ["ls-files", "functions", "selfhost", "workers", "web/src", ".github", "sw.js", "*.html", "static-locale*.js"], { cwd: root, encoding: "utf8" }).trim().split("\n");
  const bad = files.filter((file) => /evsoft\.dev|159\.195\.33\.231/.test(readFileSync(new URL(file, root), "utf8")));
  assert.deepEqual(bad, []);
});
