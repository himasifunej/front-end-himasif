/*
 * Cache disk untuk /media/** (server/routes/media/[...path].ts) di hosting tanpa CDN Vercel.
 * Aktif hanya bila NUXT_MEDIA_CACHE_DIR diisi; di Vercel dibiarkan kosong.
 *
 * - Satu file per URL upstream, plus metadata JSON. Ditulis ke file sementara lalu di-rename.
 * - Total ukuran dibatasi: yang paling lama tidak dipakai dibuang dulu (LRU).
 * - Permintaan bersamaan untuk file yang sama hanya mengambil sekali; jumlah pengambilan
 *   paralel ke hosting BE dibatasi karena semuanya datang dari satu IP server.
 * - Lewat ttlMs file tetap disajikan sambil dicek ulang (If-None-Match). Bila BE mati atau
 *   membalas halaman tantangan, file lama tetap dipakai.
 *
 * Tanpa import Nuxt supaya bisa dites langsung (tests/mediaCache.test.mjs).
 */
import { createHash, randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, open, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import type { FileHandle } from "node:fs/promises";
import { join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

export interface MediaMeta {
  url: string;
  type: string;
  size: number;
  etag: string | null;
  lastModified: string | null;
  checkedAt: number;
}

export type MediaResult =
  | { kind: "hit"; state: "HIT" | "MISS" | "STALE"; meta: MediaMeta; file: FileHandle }
  | { kind: "notfound" }
  | { kind: "bad"; status: number; type: string | null }
  /** Terlalu besar untuk di-cache: teruskan langsung. */
  | { kind: "bypass" };

type StoreResult = "stored" | Exclude<MediaResult, { kind: "hit" }>;

export interface MediaCacheOptions {
  dir: string;
  maxBytes: number;
  maxFileBytes: number;
  ttlMs: number;
  maxParallel: number;
  /** Permintaan ke upstream; header tambahan hanya untuk cek ulang (If-None-Match). */
  fetcher: (url: string, headers: Record<string, string>) => Promise<Response>;
  isAllowedType: (type: string | null) => boolean;
}

const RETRY_AFTER_FAILURE_MS = 5 * 60_000;

class TooLarge extends Error {}

export function createMediaCache(o: MediaCacheOptions) {
  const index = new Map<string, MediaMeta>(); // urutan Map = urutan pemakaian (awal = terlama)
  const inflight = new Map<string, Promise<StoreResult>>();
  const waiting: Array<() => void> = [];
  let active = 0;
  let total = 0;

  const id = (url: string) => createHash("sha256").update(url).digest("hex");
  const body = (k: string) => join(o.dir, `${k}.bin`);
  const info = (k: string) => join(o.dir, `${k}.json`);

  const ready = (async () => {
    await mkdir(o.dir, { recursive: true });
    const names = await readdir(o.dir);
    const found: Array<[string, MediaMeta]> = [];
    for (const n of names) {
      if (n.endsWith(".tmp")) await rm(join(o.dir, n), { force: true });
      if (!n.endsWith(".json")) continue;
      const k = n.slice(0, -5);
      try {
        const meta = JSON.parse(await readFile(info(k), "utf8")) as MediaMeta;
        if (id(meta.url) === k && names.includes(`${k}.bin`)) found.push([k, meta]);
        else await rm(info(k), { force: true });
      } catch {
        await rm(info(k), { force: true });
      }
    }
    found.sort((a, b) => a[1].checkedAt - b[1].checkedAt);
    for (const [k, meta] of found) {
      index.set(k, meta);
      total += meta.size;
    }
    for (const n of names) {
      if (n.endsWith(".bin") && !index.has(n.slice(0, -4))) await rm(join(o.dir, n), { force: true });
    }
    await evict(0);
  })();
  // Kegagalan dilaporkan ke pemanggil get(); jangan jadi unhandled rejection.
  ready.catch(() => {});

  async function drop(k: string) {
    const meta = index.get(k);
    if (!meta) return;
    index.delete(k);
    total -= meta.size;
    await rm(info(k), { force: true });
    await rm(body(k), { force: true });
  }

  async function evict(incoming: number) {
    for (const k of [...index.keys()]) {
      if (total + incoming <= o.maxBytes) return;
      await drop(k);
    }
  }

  async function limited<T>(fn: () => Promise<T>): Promise<T> {
    if (active >= o.maxParallel) await new Promise<void>((r) => waiting.push(r));
    else active++;
    try {
      return await fn();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else active--;
    }
  }

  async function touch(k: string, meta: MediaMeta, checkedAt: number) {
    meta.checkedAt = checkedAt;
    await writeFile(info(k), JSON.stringify(meta));
  }

  async function download(k: string, url: string, old?: MediaMeta): Promise<StoreResult> {
    const headers: Record<string, string> = {};
    if (old?.etag) headers["if-none-match"] = old.etag;
    if (old?.lastModified) headers["if-modified-since"] = old.lastModified;
    const res = await o.fetcher(url, headers);

    if (old && res.status === 304) {
      await touch(k, old, Date.now());
      return "stored";
    }
    if (res.status === 404 || res.status === 410) {
      await res.body?.cancel();
      await drop(k);
      return { kind: "notfound" };
    }
    const type = res.headers.get("content-type");
    if (res.status !== 200 || !o.isAllowedType(type) || !res.body) {
      await res.body?.cancel();
      return { kind: "bad", status: res.status, type };
    }
    const declared = Number(res.headers.get("content-length") || 0);
    if (declared > o.maxFileBytes) {
      await res.body.cancel();
      return { kind: "bypass" };
    }

    const tmp = join(o.dir, `${k}.${randomUUID()}.tmp`);
    let size = 0;
    const count = new Transform({
      transform(chunk, _enc, cb) {
        size += chunk.length;
        if (size > o.maxFileBytes) cb(new TooLarge());
        else cb(null, chunk);
      },
    });
    try {
      await pipeline(Readable.fromWeb(res.body as any), count, createWriteStream(tmp));
      // fetch sudah membuka kompresi, jadi panjangnya hanya bisa dicek tanpa content-encoding.
      if (declared && !res.headers.get("content-encoding") && size !== declared) {
        throw new Error(`terpotong: ${size} dari ${declared} byte`);
      }
      await drop(k);
      await evict(size);
      await rename(tmp, body(k));
    } catch (err) {
      await rm(tmp, { force: true });
      if (err instanceof TooLarge) return { kind: "bypass" };
      throw err;
    }
    const meta: MediaMeta = {
      url,
      type: type as string,
      size,
      etag: res.headers.get("etag"),
      lastModified: res.headers.get("last-modified"),
      checkedAt: Date.now(),
    };
    await writeFile(info(k), JSON.stringify(meta));
    index.set(k, meta);
    total += size;
    return "stored";
  }

  function load(k: string, url: string, old?: MediaMeta): Promise<StoreResult> {
    let p = inflight.get(k);
    if (!p) {
      p = limited(() => download(k, url, old)).finally(() => inflight.delete(k));
      inflight.set(k, p);
    }
    return p;
  }

  async function openHit(k: string, state: "HIT" | "MISS" | "STALE"): Promise<MediaResult | null> {
    const meta = index.get(k);
    if (!meta) return null;
    try {
      const file = await open(body(k), "r");
      index.delete(k);
      index.set(k, meta); // baru dipakai
      return { kind: "hit", state, meta, file };
    } catch {
      await drop(k);
      return null;
    }
  }

  return {
    ready,
    stats: () => ({ files: index.size, bytes: total }),
    /** Pemanggil wajib menutup `file` pada hasil "hit". */
    async get(url: string): Promise<MediaResult> {
      await ready;
      const k = id(url);
      const meta = index.get(k);
      if (meta) {
        const stale = Date.now() - meta.checkedAt > o.ttlMs;
        const hit = await openHit(k, stale ? "STALE" : "HIT");
        if (hit) {
          if (stale) {
            const keep = () => {
              // Upstream gagal: pakai file lama, coba lagi beberapa menit kemudian.
              if (index.get(k) === meta) meta.checkedAt = Date.now() - o.ttlMs + RETRY_AFTER_FAILURE_MS;
            };
            load(k, url, meta).then((r) => { if (r !== "stored" && r.kind !== "notfound") keep(); }, keep);
          }
          return hit;
        }
      }
      const r = await load(k, url);
      if (r !== "stored") return r;
      return (await openHit(k, "MISS")) ?? { kind: "bypass" };
    },
  };
}

/** Satu rentang `Range: bytes=...`. null = sajikan utuh, "invalid" = 416. */
export function parseRange(header: string | undefined, size: number): { start: number; end: number } | "invalid" | null {
  const m = /^bytes=(\d*)-(\d*)$/.exec((header || "").trim());
  if (!m || (!m[1] && !m[2])) return null;
  if (!m[1]) {
    const n = Number(m[2]);
    if (!n || !size) return "invalid";
    return { start: Math.max(0, size - n), end: size - 1 };
  }
  const start = Number(m[1]);
  const end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  if (start >= size) return "invalid";
  if (m[2] && Number(m[2]) < start) return null;
  return { start, end };
}

/** Apakah salinan di browser masih sama (If-None-Match, lalu If-Modified-Since)? */
export function notModified(meta: MediaMeta, inm: string | undefined, ims: string | undefined): boolean {
  const bare = (t: string) => t.trim().replace(/^W\//, "");
  if (inm) return !!meta.etag && inm.split(",").some((t) => t.trim() === "*" || bare(t) === bare(meta.etag as string));
  if (ims && meta.lastModified) return Date.parse(meta.lastModified) <= Date.parse(ims);
  return false;
}
