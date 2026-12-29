import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth/guards";
import {
  formatSimrsUpstreamError,
  isSimrsTunnelOriginStatus,
} from "@/lib/simrs/upstreamErrors";
import {
  fetchSimrsHistoryPatient,
  isSimrsDataIncomplete,
  type SimrsEnrichedPatient,
} from "@/lib/simrs/simrsHistoryClient";

export const dynamic = "force-dynamic";

function getSimrsBaseUrl(): string {
  const baseUrl =
    process.env.SIMRS_API_URL ||
    process.env.NEXT_PUBLIC_SIMRS_API_URL ||
    "https://simrs.inkai-jatim.org/apibdrs/apibdrs/getPasien";
  return baseUrl.endsWith("/") ? baseUrl.slice(0, -1) : baseUrl;
}

function getSiirsGatewayBaseUrl(): string {
  const raw =
    process.env.SIIRS_GATEWAY_URL ||
    process.env.NEXT_PUBLIC_SIIRS_GATEWAY_URL ||
    "http://127.0.0.1:3300";
  return raw.replace(/\/api\/(bdrs|simrs)\/?$/i, "").replace(/\/+$/, "");
}

function getLanBdrsBaseUrl(): string {
  const raw =
    process.env.SIMRS_API_URL_LAN ||
    process.env.NEXT_PUBLIC_SIMRS_API_URL_LAN ||
    "http://10.250.10.107/apibdrs/apibdrs/getPasien";
  return raw.replace(/\/+$/, "");
}

function str(v: unknown): string {
  return String(v ?? "").trim();
}

function mapGatewayData(
  d: Record<string, unknown>,
  noRm: string,
  source?: string,
): SimrsEnrichedPatient {
  return {
    norm: str(d.norm || d.pasien_norm || noRm),
    norm_asli: str(d.norm_asli || d.norm || noRm),
    nama: str(d.nama || d.name || d.pasien_nama),
    jenkel: str(d.jenkel || d.jk || d.pasien_kelamin),
    tgl_lhr: str(
      d.tgl_lhr || d.tglLahirIso || d.tglLahir || d.pasien_tanggallahir,
    ),
    alamat: str(d.alamat || d.pasien_alamat),
    kota: str(d.kota),
    alamat_lengkap: str(d.alamat_lengkap || d.alamatLengkap),
    no_hp: str(d.no_hp || d.pasien_nohp),
    no_telp: str(d.no_telp || d.pasien_notelp),
    noTelp: str(d.noTelp || d.no_hp || d.no_telp),
    jenis_pasien: str(d.jenis_pasien),
    cara_bayar: str(d.cara_bayar),
    pembiayaan: str(d.pembiayaan),
    kelas_terakhir: str(d.kelas_terakhir),
    dpjp: str(d.dpjp),
    source: str(d.source || source || "SIIRS_GATEWAY"),
  };
}

function mergeSimrsPatient(
  primary: Partial<SimrsEnrichedPatient>,
  secondary: Partial<SimrsEnrichedPatient>,
): SimrsEnrichedPatient {
  const pick = (a?: string, b?: string) => (a && a.trim() ? a.trim() : (b || "").trim());
  return {
    norm: pick(primary.norm, secondary.norm),
    norm_asli: pick(primary.norm_asli, secondary.norm_asli),
    nama: pick(primary.nama, secondary.nama),
    jenkel: pick(primary.jenkel, secondary.jenkel),
    tgl_lhr: pick(primary.tgl_lhr, secondary.tgl_lhr),
    alamat: pick(primary.alamat, secondary.alamat),
    kota: pick(primary.kota, secondary.kota),
    alamat_lengkap: pick(primary.alamat_lengkap, secondary.alamat_lengkap),
    no_hp: pick(primary.no_hp, secondary.no_hp),
    no_telp: pick(primary.no_telp, secondary.no_telp),
    noTelp: pick(primary.noTelp, secondary.noTelp),
    jenis_pasien: pick(primary.jenis_pasien, secondary.jenis_pasien),
    cara_bayar: pick(primary.cara_bayar, secondary.cara_bayar),
    pembiayaan: pick(primary.pembiayaan, secondary.pembiayaan),
    kelas_terakhir: pick(primary.kelas_terakhir, secondary.kelas_terakhir),
    dpjp: pick(primary.dpjp, secondary.dpjp),
    source: pick(secondary.source, primary.source),
  };
}

async function fetchFromSiirsGatewayServer(noRm: string): Promise<{
  hit: boolean;
  status?: string;
  data?: SimrsEnrichedPatient | null;
  notFound?: boolean;
}> {
  const gwBase = getSiirsGatewayBaseUrl();
  const gwUrl = `${gwBase}/api/simrs/pasien/${encodeURIComponent(noRm)}?history=1&limit=5`;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 12000);
  try {
    const headers: Record<string, string> = {};
    const token = process.env.SIIRS_GATEWAY_TOKEN?.trim();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
      headers["X-Gateway-Token"] = token;
    }
    const res = await fetch(gwUrl, {
      cache: "no-store",
      headers,
      signal: controller.signal,
    });
    clearTimeout(timeoutId);
    const body = (await res.json().catch(() => null)) as {
      ok?: boolean;
      found?: boolean;
      source?: string;
      data?: Record<string, unknown>;
      error?: string;
    } | null;

    if (res.ok && body?.found && body?.data) {
      return {
        hit: true,
        status: "Ok",
        data: mapGatewayData(body.data, noRm, body.source),
      };
    }

    if (res.status === 404 && body && body.found === false && !body.error) {
      return { hit: true, notFound: true, status: "Failure", data: null };
    }
    return { hit: false };
  } catch {
    clearTimeout(timeoutId);
    return { hit: false };
  }
}

async function fetchFromLanBdrsServer(
  noRm: string,
): Promise<{ hit: boolean; json?: Record<string, unknown> }> {
  const lanBase = getLanBdrsBaseUrl();
  const lanUrl = `${lanBase}/${encodeURIComponent(noRm)}`;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 4000);
  try {
    const res = await fetch(lanUrl, {
      cache: "no-store",
      signal: controller.signal,
    });
    clearTimeout(timeoutId);
    if (!res.ok) return { hit: false };
    const json = (await res.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    if (json && typeof json === "object") {
      return { hit: true, json };
    }
    return { hit: false };
  } catch {
    clearTimeout(timeoutId);
    return { hit: false };
  }
}

async function enrichFromSimrsHistoryIfNeeded(
  noRm: string,
  base: Partial<SimrsEnrichedPatient>,
): Promise<SimrsEnrichedPatient> {
  if (!isSimrsDataIncomplete(base)) {
    return mergeSimrsPatient(base, {});
  }
  try {
    const hist = await fetchSimrsHistoryPatient(noRm);
    if (hist.found && hist.data) {
      return mergeSimrsPatient(base, hist.data);
    }
  } catch (err) {
    console.warn("[SIMRS Proxy] Direct SIMRS History enrich failed:", err);
  }
  return mergeSimrsPatient(base, {});
}

export async function GET(request: Request) {
  try {
    const user = await requireUser();
    if (!user.ok) return user.response;

    const { searchParams } = new URL(request.url);
    const noRm = searchParams.get("noRm")?.trim();

    if (!noRm) {
      return NextResponse.json(
        { ok: false, error: "No. RM wajib diisi" },
        { status: 400 },
      );
    }

    const isCloudServer = process.env.VERCEL === "1";

    // Saat dijalankan lokal (dual-system dengan SIIRS / jaringan LAN RS),
    // coba SIIRS Gateway -> SIMRS History (10.255.200.252) -> LAN BDRS (10.250.10.107).
    if (!isCloudServer) {
      const gwResult = await fetchFromSiirsGatewayServer(noRm);
      if (gwResult.hit) {
        if (!gwResult.notFound && gwResult.data) {
          const enriched = await enrichFromSimrsHistoryIfNeeded(
            noRm,
            gwResult.data,
          );
          console.log(`[SIMRS Proxy] SIIRS Gateway hit found=true`);
          return NextResponse.json({
            ok: true,
            status: "Ok",
            data: enriched,
          });
        }
        console.log(`[SIMRS Proxy] SIIRS Gateway hit found=false`);
        return NextResponse.json({
          ok: true,
          status: gwResult.status,
          data: null,
        });
      }

      // Gateway port 3300 mati -> login langsung ke SIMRS Web (10.255.200.252/SIMRS)
      try {
        const directHist = await fetchSimrsHistoryPatient(noRm);
        if (directHist.found && directHist.data) {
          console.log(`[SIMRS Proxy] Direct SIMRS History hit`);
          return NextResponse.json({
            ok: true,
            status: "Ok",
            data: directHist.data,
          });
        }
      } catch (histErr) {
        console.warn("[SIMRS Proxy] Direct SIMRS History unavailable:", histErr);
      }

      const lanResult = await fetchFromLanBdrsServer(noRm);
      if (lanResult.hit && lanResult.json) {
        console.log(`[SIMRS Proxy] LAN BDRS hit:`, !!lanResult.json.data);
        const lanData = lanResult.json.data as
          | Record<string, unknown>
          | undefined;
        if (lanData && typeof lanData === "object") {
          const enriched = await enrichFromSimrsHistoryIfNeeded(
            noRm,
            mapGatewayData(lanData, noRm, "BDRS_LAN"),
          );
          return NextResponse.json({
            ok: true,
            ...lanResult.json,
            data: enriched,
          });
        }
        return NextResponse.json({ ok: true, ...lanResult.json });
      }
    }

    const cleanBaseUrl = getSimrsBaseUrl();
    const simrsUrl = `${cleanBaseUrl}/${encodeURIComponent(noRm)}`;
    // Log base saja (path getPasien) — No. RM cukup untuk debug ops, tanpa body pasien
    console.log(`[SIMRS Proxy] base=${cleanBaseUrl} noRmLen=${noRm.length}`);

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 5000);

    try {
      const res = await fetch(simrsUrl, {
        cache: "no-store",
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (!res.ok) {
        const text = await res.text().catch(() => "");
        console.error(
          `[SIMRS Proxy] upstream HTTP ${res.status} base=${cleanBaseUrl} bodyLen=${text.length}`,
        );
        const error = formatSimrsUpstreamError(res.status, cleanBaseUrl);
        const statusOut = isSimrsTunnelOriginStatus(res.status)
          ? 502
          : res.status;
        return NextResponse.json(
          {
            ok: false,
            error,
            upstreamStatus: res.status,
            code: "SIMRS_UPSTREAM",
          },
          { status: statusOut },
        );
      }

      const json = await res.json();
      console.log(`[SIMRS Proxy] SIMRS Data Found:`, !!json.data);
      return NextResponse.json({ ok: true, ...json });
    } catch (err: unknown) {
      clearTimeout(timeoutId);
      const name =
        err && typeof err === "object" && "name" in err
          ? String((err as { name?: string }).name)
          : "";
      if (name === "AbortError") {
        return NextResponse.json(
          {
            ok: false,
            error:
              "Koneksi ke SIMRS timeout (5 detik).\n\n" +
              "Server cloud (Vercel) mungkin tidak menjangkau origin. " +
              "Perbaiki Cloudflare Tunnel (docs/simrs-tunnel.md) atau pakai idik lokal / bot LAN.",
            code: "SIMRS_TIMEOUT",
          },
          { status: 504 },
        );
      }
      throw err;
    }
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Gagal terhubung ke SIMRS";
    console.error("❌ SIMRS Proxy Error:", err);
    return NextResponse.json(
      { ok: false, error: message },
      { status: 500 },
    );
  }
}
