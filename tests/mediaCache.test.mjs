import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMediaCache, notModified, parseRange } from "../server/utils/mediaCache.ts";

async function setup(t, respond, opts = {}) {
  const dir = opts.dir ?? (await mkdtemp(join(tmpdir(), "media-cache-")));
  if (!opts.dir) t.after(() => rm(dir, { recursive: true, force: true }));
  const calls = [];
  const cache = createMediaCache({
    dir, maxBytes: 100, maxFileBytes: 60, ttlMs: 60_000, maxParallel: 2,
    isAllowedType: (x) => /^image\//.test(x || ""),
    fetcher: async (url, headers) => { calls.push({ url, headers }); return respond(url, headers, calls.length); },
    ...opts,
  });
  const read = async (url) => {
    const r = await cache.get(url);
    if (r.kind !== "hit") return r;
    const text = await r.file.readFile("utf8");
    await r.file.close();
    return { ...r, text };
  };
  return { dir, calls, cache, read };
}
const img = (s, h = {}) => new Response(s, { headers: { "content-type": "image/png", etag: '"a"', ...h } });

test("MISS lalu HIT, dan tetap ada setelah restart", async (t) => {
  const a = await setup(t, () => img("data"));
  assert.equal((await a.read("u")).state, "MISS");
  const hit = await a.read("u");
  assert.deepEqual([hit.state, hit.text], ["HIT", "data"]);
  const b = await setup(t, () => { throw new Error("tidak boleh dipanggil"); }, { dir: a.dir });
  assert.equal((await b.read("u")).text, "data");
  assert.equal(a.calls.length, 1);
});

test("permintaan bersamaan hanya mengambil sekali", async (t) => {
  const a = await setup(t, async () => { await new Promise((r) => setTimeout(r, 20)); return img("x"); });
  await Promise.all([1, 2, 3, 4].map(() => a.read("u")));
  assert.equal(a.calls.length, 1);
});

test("pengambilan paralel dibatasi", async (t) => {
  let now = 0, peak = 0;
  const a = await setup(t, async () => {
    peak = Math.max(peak, ++now);
    await new Promise((r) => setTimeout(r, 10));
    now--;
    return img("x");
  });
  await Promise.all(["1", "2", "3", "4", "5"].map((u) => a.read(u)));
  assert.equal(peak, 2);
  assert.equal(a.calls.length, 5);
});

test("batas ukuran: yang paling lama tidak dipakai dibuang", async (t) => {
  const a = await setup(t, () => img("x".repeat(40)));
  await a.read("1"); await a.read("2"); await a.read("1"); await a.read("3");
  assert.deepEqual(a.cache.stats(), { files: 2, bytes: 80 });
  assert.equal((await a.read("1")).state, "HIT");
  assert.equal((await a.read("2")).state, "MISS");
  assert.equal((await readdir(a.dir)).length, 4);
});

test("halaman tantangan HTML dan file terpotong tidak disimpan", async (t) => {
  const a = await setup(t, (u) =>
    u === "html" ? new Response("One moment", { headers: { "content-type": "text/html" } }) : img("abc", { "content-length": "10" }));
  assert.equal((await a.read("html")).kind, "bad");
  await assert.rejects(a.read("potong"), /terpotong/);
  assert.deepEqual(await readdir(a.dir), []);
});

test("file terlalu besar dilewatkan", async (t) => {
  const a = await setup(t, () => img("x".repeat(61)));
  assert.equal((await a.read("u")).kind, "bypass");
  assert.deepEqual(await readdir(a.dir), []);
});

test("kedaluwarsa: file lama tetap disajikan saat BE menantang; 304 memperpanjang", async (t) => {
  let mode = "ok";
  const a = await setup(t, () =>
    mode === "ok" ? img("lama") : mode === "304" ? new Response(null, { status: 304 })
      : new Response("One moment", { headers: { "content-type": "text/html" } }), { ttlMs: -1 });
  await a.read("u");
  mode = "html";
  assert.equal((await a.read("u")).text, "lama");
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(a.calls[1].headers["if-none-match"], '"a"');
  mode = "304";
  assert.equal((await a.read("u")).text, "lama");
});

test("parseRange", () => {
  assert.deepEqual(parseRange("bytes=0-1", 10), { start: 0, end: 1 });
  assert.deepEqual(parseRange("bytes=4-", 10), { start: 4, end: 9 });
  assert.deepEqual(parseRange("bytes=-3", 10), { start: 7, end: 9 });
  assert.deepEqual(parseRange("bytes=5-99", 10), { start: 5, end: 9 });
  assert.equal(parseRange("bytes=10-", 10), "invalid");
  assert.equal(parseRange("bytes=0-1,3-4", 10), null);
  assert.equal(parseRange(undefined, 10), null);
});

test("notModified", () => {
  const m = { etag: '"a"', lastModified: "Mon, 07 Dec 2026 00:00:00 GMT" };
  assert.equal(notModified(m, 'W/"a"', undefined), true);
  assert.equal(notModified(m, '"b"', "Tue, 08 Dec 2026 00:00:00 GMT"), false);
  assert.equal(notModified(m, undefined, "Tue, 08 Dec 2026 00:00:00 GMT"), true);
  assert.equal(notModified(m, undefined, undefined), false);
});
