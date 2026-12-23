import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createFsKvNamespace } from "../adapters/kv-fs.mjs";

test("the sweep removes only long-expired keys", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "ss-sweep-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = createFsKvNamespace(dir);
  await store.put("keep:forever", "a");
  await store.put("cache:month", "b", { expirationTtl: 30 * 24 * 3600 });
  await store.put("cache:minute", "c", { expirationTtl: 60 });
  await writeFile(path.join(dir, "broken"), "{not json");
  await writeFile(path.join(dir, "half.tmp-1-ab"), JSON.stringify({ v: "x", e: 1 }));
  const before = await readFile(path.join(dir, "keep%3Aforever"), "utf8");

  assert.equal(await store.sweepExpired(), 0);
  assert.equal(await store.sweepExpired(Date.now() + 30 * 60 * 1000), 0, "expired under an hour ago");
  assert.equal(await store.sweepExpired(Date.now() + 2 * 60 * 60 * 1000), 1);
  assert.deepEqual((await readdir(dir)).sort(), ["broken", "cache%3Amonth", "half.tmp-1-ab", "keep%3Aforever"]);
  assert.equal(await readFile(path.join(dir, "keep%3Aforever"), "utf8"), before);
});
