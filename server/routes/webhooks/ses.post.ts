/**
 * POST /webhooks/ses -> `${origin BE}/webhooks/ses`: notifikasi bounce/complaint SES lewat SNS.
 * Lihat utils/emailAssets.ts.
 *
 * Body diteruskan apa adanya: keasliannya dicek BE (tanda tangan SNS + TopicArn yang dikenal,
 * app/EmailCenter/SnsMessage.php di BE), jadi proxy ini tidak perlu memercayai pengirim.
 * Respons BE diteruskan hanya bila JSON (Laravel); halaman tantangan -> 502 supaya SNS mengulang.
 */
import { SNS_HEADERS, beOrigin, isJsonType } from "../../../utils/emailAssets";

const MAX_BODY_BYTES = 256 * 1024; // pesan SNS maksimal 256 KB
const UPSTREAM_TIMEOUT_MS = 15_000;

export default defineEventHandler(async (event) => {
  const declared = Number(getRequestHeader(event, "content-length") || 0);
  if (declared > MAX_BODY_BYTES) {
    throw createError({ statusCode: 413, statusMessage: "Payload Too Large" });
  }
  const body = (await readRawBody(event, "utf8")) || "";
  if (!body) {
    throw createError({ statusCode: 400, statusMessage: "Bad Request" });
  }
  if (Buffer.byteLength(body) > MAX_BODY_BYTES) {
    throw createError({ statusCode: 413, statusMessage: "Payload Too Large" });
  }

  const headers: Record<string, string> = {
    "content-type": getRequestHeader(event, "content-type") || "text/plain; charset=UTF-8",
    accept: "application/json",
  };
  for (const h of SNS_HEADERS) {
    const v = getRequestHeader(event, h);
    if (v) headers[h] = v;
  }

  let res: Response;
  try {
    res = await fetch(`${beOrigin(useRuntimeConfig(event).beApiBase)}/webhooks/ses`, {
      method: "POST",
      headers,
      body,
      redirect: "manual",
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch (err) {
    console.error("[webhooks/ses] upstream gagal", (err as Error)?.message);
    throw createError({ statusCode: 502, statusMessage: "Bad Gateway" });
  }

  const contentType = res.headers.get("content-type");
  const text = await res.text();
  setResponseHeader(event, "cache-control", "no-store");
  if (!isJsonType(contentType)) {
    console.error("[webhooks/ses] upstream bukan JSON", res.status, contentType);
    throw createError({ statusCode: 502, statusMessage: "Bad Gateway" });
  }
  setResponseStatus(event, res.status);
  setResponseHeader(event, "content-type", "application/json");
  return text;
});
