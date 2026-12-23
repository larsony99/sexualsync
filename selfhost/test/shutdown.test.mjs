import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

test("SIGTERM (docker stop) exits cleanly", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "ss-stop-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const child = spawn(process.execPath, [fileURLToPath(new URL("../server.mjs", import.meta.url))], {
    env: { PATH: process.env.PATH, PORT: "0", HOST: "127.0.0.1", SELF_HOST_TARGET: "node", SELFHOST_DATA_DIR: dir },
  });
  t.after(() => child.kill("SIGKILL"));
  let output = "";
  const exited = new Promise((resolve) => child.once("exit", (code, signal) => resolve({ code, signal })));
  await new Promise((resolve, reject) => {
    const read = (chunk) => { output += chunk; if (output.includes("realtime live room")) resolve(); };
    child.stdout.on("data", read);
    child.stderr.on("data", read);
    exited.then(() => reject(new Error(`exited before it was ready:\n${output}`)));
  });
  // The ready line is printed just before the signal handlers are set, so wait for a real reply too.
  const health = await fetch(`${/listening on (http:\S+)/.exec(output)[1]}/api/health`);
  assert.equal(health.status, 200);
  child.kill("SIGTERM");
  assert.deepEqual(await exited, { code: 0, signal: null }, output);
  assert.doesNotMatch(output, /ReferenceError/);
});
