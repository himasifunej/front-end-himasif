// npm test  (node --experimental-strip-types --test)
import { test } from "node:test";
import assert from "node:assert/strict";
import { safeEmailAssetPath, emailAssetQuery, isImageType, isJsonType, beOrigin } from "../utils/emailAssets.ts";

test("safeEmailAssetPath: aset email BE boleh", () => {
  for (const p of [
    "mail/illo/award.png",
    "mail/banner/pemilihan-2026-2027.jpg",
    "mail/countdown.gif",
    "cms/images/himasif-logo-white-192.png",
    "uploads/email-center/20261208-abc123.jpg",
  ]) assert.equal(safeEmailAssetPath(p), p);
});

test("safeEmailAssetPath: selain itu ditolak", () => {
  for (const p of [
    "", "index.php", "storage/1/a.png", "cms/login", "api/vote", "uploads/other/a.png",
    "mail/../.env", "mail/%2e%2e/.env", "mail//a.png", "mail/.htaccess", "mail/a b.png",
    "uploads/email-center/../../.env", "mail/a\\b.png", "mail/a.png?x=1",
    "mail/" + "a/".repeat(6) + "x.png", "mail/" + "x".repeat(400),
  ]) assert.equal(safeEmailAssetPath(p), null, p);
});

test("emailAssetQuery: hanya u & s untuk countdown", () => {
  assert.equal(emailAssetQuery("mail/countdown.gif", { u: "1765000000", s: "0123abcd4567ef89" }), "?u=1765000000&s=0123abcd4567ef89");
  assert.equal(emailAssetQuery("mail/countdown.gif", { u: "1x", s: "0123abcd" }), "");
  assert.equal(emailAssetQuery("mail/countdown.gif", { u: "1", s: "ZZZZZZZZ" }), "");
  assert.equal(emailAssetQuery("mail/countdown.gif", { u: "1", s: "0123abcd&x=1" }), "");
  assert.equal(emailAssetQuery("mail/illo/key.png", { u: "1", s: "0123abcd" }), "");
});

test("isImageType / isJsonType", () => {
  assert.ok(isImageType("image/png"));
  assert.ok(isImageType("image/gif"));
  assert.ok(isImageType("image/jpeg; charset=binary"));
  assert.ok(!isImageType("text/html; charset=UTF-8"));
  assert.ok(!isImageType("image/svg+xml"));
  assert.ok(!isImageType(null));
  assert.ok(isJsonType("application/json"));
  assert.ok(isJsonType("application/json; charset=UTF-8"));
  assert.ok(!isJsonType("text/html"));
});

test("beOrigin", () => {
  assert.equal(beOrigin("https://v2.himasif.id/api"), "https://v2.himasif.id");
  assert.equal(beOrigin("https://preview.himasif.id/api/"), "https://preview.himasif.id");
});
