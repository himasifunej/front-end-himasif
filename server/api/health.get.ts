/** Health check container: proses hidup dan env wajib terisi. Tidak memanggil BE. */
export default defineEventHandler((event) => {
  setResponseHeader(event, "cache-control", "no-store");
  const ok = !!useRuntimeConfig(event).beApiKey;
  setResponseStatus(event, ok ? 200 : 503);
  return { ok };
});
