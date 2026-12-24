import test from "node:test";
import assert from "node:assert/strict";
import { applyClientIp } from "../server/utils/clientIp.ts";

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
