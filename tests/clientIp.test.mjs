import test from "node:test";
import assert from "node:assert/strict";
import { applyClientIp, isIndexable } from "../server/utils/clientIp.ts";

test("header palsu dari pengunjung ditimpa IP dari proxy", () => {
  const h = { "x-real-ip": "1.1.1.1", "x-forwarded-for": "1.1.1.1, 9.9.9.9", "cf-connecting-ip": "203.0.113.7" };
  applyClientIp(h, "CF-Connecting-IP");
  assert.equal(h["x-real-ip"], "203.0.113.7");
  assert.equal(h["x-forwarded-for"], "203.0.113.7");
});

test("tanpa konfigurasi (Vercel) atau tanpa header proxy (SSR internal): tidak diubah", () => {
  const h = { "x-real-ip": "1.1.1.1", "cf-connecting-ip": "203.0.113.7" };
  applyClientIp(h, "");
  assert.equal(h["x-real-ip"], "1.1.1.1");
  const ssr = { "x-real-ip": "203.0.113.7" };
  applyClientIp(ssr, "cf-connecting-ip");
  assert.equal(ssr["x-real-ip"], "203.0.113.7");
  const bad = { "x-real-ip": "1.1.1.1", "cf-connecting-ip": "bukan-ip" };
  applyClientIp(bad, "cf-connecting-ip");
  assert.equal(bad["x-real-ip"], "1.1.1.1");
});

test("dua jalur: Cloudflare (cf-connecting-ip) dan proxy publik (x-real-ip, cf dibuang proxy)", () => {
  const list = "cf-connecting-ip,x-real-ip";
  const cf = { "cf-connecting-ip": "203.0.113.7", "x-real-ip": "1.1.1.1" };
  applyClientIp(cf, list);
  assert.equal(cf["x-real-ip"], "203.0.113.7");
  const edge = { "x-real-ip": "198.51.100.9", "x-forwarded-for": "1.1.1.1" };
  applyClientIp(edge, list);
  assert.equal(edge["x-forwarded-for"], "198.51.100.9");
});

test("isIndexable: hanya hostname produksi", () => {
  const l = "himasif.id, www.himasif.id";
  assert.equal(isIndexable("himasif.id", l), true);
  assert.equal(isIndexable("HIMASIF.id:443", l), true);
  assert.equal(isIndexable("fe-himasif.tiyoouw.my.id", l), false);
  assert.equal(isIndexable(undefined, l), false);
  assert.equal(isIndexable("apa.saja", ""), true);
});
