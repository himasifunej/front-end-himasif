// npm test  (node --experimental-strip-types --test)
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  toMediaUrl,
  rewriteMediaUrls,
  rewriteMediaText,
  safeStoragePath,
  encodeStoragePath,
  isAllowedMediaType,
} from "../utils/media.ts";

const O = "https://dev.himasif.id";

test("toMediaUrl: URL storage BE -> /media", () => {
  assert.equal(toMediaUrl("https://v2.himasif.id/storage/124/9.-ITC.png"), "/media/124/9.-ITC.png");
  assert.equal(toMediaUrl("https://preview.himasif.id/storage/593/0413(1).mp4", O), `${O}/media/593/0413(1).mp4`);
  assert.equal(toMediaUrl("https://v2.himasif.id/storage/687/IMG_6008-(1).jpg", O + "/"), `${O}/media/687/IMG_6008-(1).jpg`);
  // spasi / karakter ter-encode tetap ter-encode sekali
  assert.equal(toMediaUrl("https://v2.himasif.id/storage/9/Foto%20Ketua.jpg"), "/media/9/Foto%20Ketua.jpg");
  assert.equal(toMediaUrl("HTTPS://V2.HIMASIF.ID/storage/1/a.webp"), "/media/1/a.webp");
});

test("toMediaUrl: selain storage BE tidak disentuh", () => {
  for (const u of [
    "https://v2.himasif.id/api/blog",
    "https://v2.himasif.id/paste/abc",
    "https://evil.example/storage/1/a.png",
    "https://v2.himasif.id.evil.example/storage/1/a.png",
    "https://user:pw@v2.himasif.id/storage/1/a.png",
    "https://v2.himasif.id:8443/storage/1/a.png",
    "https://v2.himasif.id/storage/../.env",
    "https://v2.himasif.id/storage/%2e%2e/.env",
    "https://v2.himasif.id/storage/",
    "/img/logo/himasif-white.png",
    "https://placehold.co/600x400?text=Not+Found",
    "bukan url",
    "",
  ]) {
    assert.equal(toMediaUrl(u, O), u, u);
  }
});

test("rewriteMediaUrls: objek bersarang, input tidak diubah", () => {
  const input = {
    code: 200,
    result: [
      {
        id: 1,
        title: "Gathering",
        logo: [{ url: "https://v2.himasif.id/storage/14/Gathering-SI.png", name: "x" }],
        video: [{ url: "https://v2.himasif.id/storage/230/Gathering.mp4" }],
        link: "https://himasif.id/app/program",
        count: 3,
        active: true,
        nothing: null,
      },
    ],
  };
  const copy = structuredClone(input);
  const out = rewriteMediaUrls(input, O);
  assert.deepEqual(input, copy);
  assert.equal(out.result[0].logo[0].url, `${O}/media/14/Gathering-SI.png`);
  assert.equal(out.result[0].video[0].url, `${O}/media/230/Gathering.mp4`);
  assert.equal(out.result[0].link, "https://himasif.id/app/program");
  assert.equal(out.result[0].count, 3);
  assert.equal(out.result[0].active, true);
  assert.equal(out.result[0].nothing, null);
  assert.equal(rewriteMediaUrls(null), null);
});

test("rewriteMediaText: URL tertanam di HTML blog", () => {
  const html = '<p><img src="https://v2.himasif.id/storage/5/a.png"> dan <a href="https://v2.himasif.id/storage/6/c.pdf?x=1&amp;y=2">pdf</a> https://v2.himasif.id/api/x</p>';
  assert.equal(
    rewriteMediaText(html),
    '<p><img src="/media/5/a.png"> dan <a href="/media/6/c.pdf?x=1&amp;y=2">pdf</a> https://v2.himasif.id/api/x</p>',
  );
  assert.equal(
    rewriteMediaText('<img src="https://preview.himasif.id/storage/7/x.webp" />', O),
    `<img src="${O}/media/7/x.webp" />`,
  );
  assert.equal(rewriteMediaText("teks biasa"), "teks biasa");
});

test("safeStoragePath: hanya path storage yang aman", () => {
  assert.equal(safeStoragePath("124/9.-ITC.png"), "124/9.-ITC.png");
  assert.equal(safeStoragePath("593/0413(1).mp4"), "593/0413(1).mp4");
  assert.equal(safeStoragePath("9/Foto%20Ketua.jpg"), "9/Foto Ketua.jpg");
  assert.equal(safeStoragePath("12/conversions/a-thumb.jpg"), "12/conversions/a-thumb.jpg");
  for (const bad of [
    "",
    "../.env",
    "1/../../.env",
    "%2e%2e/.env",
    "1/%2e%2e/%2e%2e/etc/passwd",
    "1//a.png",
    "/1/a.png",
    "1/a.png/",
    "1\\a.png",
    "1/a%00.png",
    "1/a.png?x=1",
    "1/a.png#x",
    "https://evil.example/a.png",
    "1/%E0%A4%A",
    "a/b/c/d/e/f/g.png",
    "1/" + "a".repeat(600),
  ]) {
    assert.equal(safeStoragePath(bad), null, bad);
  }
});

test("encodeStoragePath: per segmen", () => {
  assert.equal(encodeStoragePath("9/Foto Ketua.jpg"), "9/Foto%20Ketua.jpg");
  assert.equal(encodeStoragePath("593/0413(1).mp4"), "593/0413(1).mp4");
  assert.equal(encodeStoragePath("1/a&b.png"), "1/a%26b.png");
});

test("isAllowedMediaType: HTML tantangan ditolak", () => {
  assert.equal(isAllowedMediaType("image/png"), true);
  assert.equal(isAllowedMediaType("image/webp"), true);
  assert.equal(isAllowedMediaType("video/mp4"), true);
  assert.equal(isAllowedMediaType("image/svg+xml"), true);
  assert.equal(isAllowedMediaType("text/html; charset=UTF-8"), false);
  assert.equal(isAllowedMediaType("application/json"), false);
  assert.equal(isAllowedMediaType("application/octet-stream"), false);
  assert.equal(isAllowedMediaType(""), false);
  assert.equal(isAllowedMediaType(null), false);
});
