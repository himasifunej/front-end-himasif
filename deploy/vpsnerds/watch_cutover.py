#!/usr/bin/env python3
"""Pantau perpindahan himasif.id: DNS, sertifikat, halaman. Hanya membaca (GET).

  python deploy/vpsnerds/watch_cutover.py            ulang tiap 60 dtk sampai semua OK (keluar 0), maksimal 5 jam
  python deploy/vpsnerds/watch_cutover.py --once     sekali saja (keluar 1 bila ada yang belum)

Jalankan dari LUAR server (laptop): dari server sendiri, IP publiknya tidak melewati proxy publik.
"""
import json, socket, ssl, sys, time, urllib.request

IP = "139.180.154.21"
DOH = {"google": "https://dns.google/resolve", "cloudflare": "https://cloudflare-dns.com/dns-query"}
# Tidak boleh berubah saat cutover.
KEEP = [("himasif.id", "MX", "10 mail.himasif.id."), ("mail.himasif.id", "A", "103.76.121.148"),
        ("v2.himasif.id", "A", "103.76.121.148"), ("himasif.id", "TXT", "v=spf1 include:spf.idcloudhost.com"),
        ("_dmarc.himasif.id", "TXT", "v=DMARC1"), ("default._domainkey.himasif.id", "TXT", "v=DKIM1")]


def doh(base, name, kind):
    req = urllib.request.Request(f"{base}?name={name}&type={kind}", headers={"accept": "application/dns-json"})
    with urllib.request.urlopen(req, timeout=10) as r:
        return [a["data"] for a in json.load(r).get("Answer", [])]


def get(host, path, headers=None, tls=True, verify=True):
    """GET langsung ke server baru, tidak bergantung pada cache DNS di komputer ini."""
    s = socket.create_connection((IP, 443 if tls else 80), timeout=20)
    if tls:
        ctx = ssl.create_default_context()
        if not verify:
            ctx.check_hostname, ctx.verify_mode = False, ssl.CERT_NONE
        s = ctx.wrap_socket(s, server_hostname=host)
    with s:
        cert = s.getpeercert() if tls and verify else None
        h = {"Host": host, "User-Agent": "himasif-cutover-watch", "Connection": "close", **(headers or {})}
        s.sendall((f"GET {path} HTTP/1.0\r\n" + "".join(f"{k}: {v}\r\n" for k, v in h.items()) + "\r\n").encode())
        raw = b""
        while chunk := s.recv(65536):
            raw += chunk
    head, _, body = raw.partition(b"\r\n\r\n")
    lines = head.decode("latin1").split("\r\n")
    return int(lines[0].split()[1]), {k.lower(): v for k, v in (l.split(": ", 1) for l in lines[1:] if ": " in l)}, body, cert


def run(verify=True):
    res = []

    def check(name, fn):
        try:
            ok, info = fn()
        except Exception as e:
            ok, info = False, f"{type(e).__name__}: {e}"
        res.append(ok)
        print(f"  {'OK   ' if ok else 'BELUM'} {name}: {str(info)[:150]}")

    def points_here(base, host):
        a = [x for x in doh(base, host, "A") if x.replace(".", "").isdigit()]
        return a == [IP], a
    for who, base in DOH.items():
        for host in ("himasif.id", "www.himasif.id"):
            check(f"DNS {host} ({who})", lambda: points_here(base, host))
    def kept(name, kind, want):
        a = doh(DOH["google"], name, kind)
        return any(want in x.replace('"', "") for x in a), a
    for keep in KEEP:
        check(f"tetap: {keep[1]} {keep[0]}", lambda: kept(*keep))
    for host in ("himasif.id", "www.himasif.id"):
        def cert():
            c = get(host, "/api/health", verify=verify)[3]
            return (True, "tidak diverifikasi") if c is None else (True, f"berlaku sampai {c['notAfter']}, {dict(x[0] for x in c['issuer']).get('organizationName')}")
        check(f"sertifikat {host}", cert)

    def page(path, needle, ctype="text/html"):
        def f():
            t = time.time()
            st, h, b, _ = get("himasif.id", path, verify=verify)
            return st == 200 and ctype in h.get("content-type", "") and needle in b and "x-robots-tag" not in h, f"{st} {len(b)} B {time.time() - t:.2f} dtk"
        return f
    for p in ("/", "/app/program", "/app/blog", "/app/blog/1", "/app/store", "/app/vote"):
        check(f"halaman {p}", page(p, b"/_nuxt/"))
    check("API", page("/api/be/setting", b"{", "application/json"))
    check("gambar", page("/media/121/TemuAlumni.png", b"PNG", "image/png"))

    check("berkas besar utuh", lambda: ((n := len(get("himasif.id", "/img/1.jpg", verify=verify)[2])) == 3020837, f"{n} B"))

    def video():
        st, h, b, _ = get("himasif.id", "/media/593/0413%281%29.mp4", {"Range": "bytes=0-99"}, verify=verify)
        return st == 206 and len(b) == 100, f"{st} {h.get('content-range')}"
    check("video (Range)", video)

    def redirect(host, tls, want):
        def f():
            st, h, _, _ = get(host, "/app/blog?x=1", tls=tls, verify=verify)
            return st in (301, 308) and h.get("location") == want, f"{st} {h.get('location')}"
        return f
    check("http -> https", redirect("himasif.id", False, "https://himasif.id/app/blog?x=1"))
    check("www -> himasif.id", redirect("www.himasif.id", True, "https://himasif.id/app/blog?x=1"))
    return all(res)


if __name__ == "__main__":
    insecure = "--insecure" in sys.argv  # uji sebelum cutover, dengan sertifikat sementara
    end = time.time() + 5 * 3600
    while True:
        print(time.strftime("%H:%M:%S"), flush=True)
        if run(verify=not insecure):
            print("SEMUA OK"); sys.exit(0)
        if "--once" in sys.argv or time.time() > end:
            sys.exit(1)
        time.sleep(60)
