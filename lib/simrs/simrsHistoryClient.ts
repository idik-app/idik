import http from "node:http";
import https from "node:https";

const SIMRS_MAX_HEADER_SIZE = 262144;
const SIMRS_TIMEOUT_MS = 10000;
const SIMRS_SESSION_TTL_MS = 30 * 60 * 1000;

export type SimrsEnrichedPatient = {
  norm: string;
  norm_asli: string;
  nama: string;
  jenkel: string;
  tgl_lhr: string;
  alamat: string;
  kota: string;
  alamat_lengkap?: string;
  no_hp?: string;
  no_telp?: string;
  noTelp?: string;
  jenis_pasien?: string;
  cara_bayar?: string;
  pembiayaan?: string;
  kelas_terakhir?: string;
  dpjp?: string;
  source?: string;
};

type HttpResp = {
  statusCode: number;
  setCookies: string[];
  body: string;
};

const sessionState: {
  cookies: string[];
  expiresAt: number;
  loginPromise: Promise<string[]> | null;
} = {
  cookies: [],
  expiresAt: 0,
  loginPromise: null,
};

function getConfig() {
  const baseUrl = (
    process.env.SIMRS_HISTORY_URL ||
    process.env.SIMRS_BASE_URL ||
    "http://10.255.200.252/SIMRS"
  ).replace(/\/+$/, "");
  const username = (process.env.SIMRS_USERNAME || "admin").trim();
  const password = process.env.SIMRS_PASSWORD || "123456";
  return { baseUrl, username, password };
}

function cleanStr(val: unknown): string {
  if (val === null || val === undefined) return "";
  return String(val).replace(/\s+/g, " ").trim();
}

function normalizeDigits(val: unknown): string {
  return String(val ?? "").replace(/\D/g, "").trim();
}

function mergeCookies(existing: string[], incoming: string[]): string[] {
  const map = new Map<string, string>();
  for (const c of [...existing, ...incoming]) {
    const idx = c.indexOf("=");
    if (idx > 0) map.set(c.slice(0, idx), c.slice(idx + 1));
  }
  return Array.from(map.entries()).map(([k, v]) => `${k}=${v}`);
}

function parseExtJsJson(rawText: string): Record<string, unknown> {
  let clean = String(rawText || "").trim();
  if (!clean) return { total: 0, results: [] };
  if (clean.startsWith("(") && clean.endsWith(")")) {
    clean = clean.slice(1, -1).trim();
  }
  if (/^\{\s*failure\s*:\s*true\s*\}$/i.test(clean)) {
    return { total: 0, results: [], failure: true };
  }
  try {
    return JSON.parse(clean) as Record<string, unknown>;
  } catch {
    const quoted = clean.replace(
      /([{,]\s*)([A-Za-z_][A-Za-z0-9_]*)(\s*:)/g,
      '$1"$2"$3',
    );
    return JSON.parse(quoted) as Record<string, unknown>;
  }
}

function mapPembiayaan(rawText: string): string {
  const s = String(rawText || "").trim().toUpperCase();
  if (!s) return "";
  if (s.includes("UMUM") || s.includes("PRIBADI")) return "Umum";
  if (
    s.includes("JKK") ||
    s.includes("JASA RAHARJA") ||
    s.includes("BPJS TK") ||
    s.includes("KETENAGAKERJAAN")
  ) {
    return "JKK";
  }
  if (
    s.includes("NON PBI") ||
    s.includes("NPBI") ||
    s.includes("MANDIRI") ||
    s.includes("PPU")
  ) {
    if (s.includes("3") || s.includes("III")) return "NPBI 3";
    if (s.includes("2") || s.includes("II")) return "NPBI 2";
    return "NPBI 1";
  }
  if (
    s.includes("PBI") ||
    s.includes("JAMKESDA") ||
    s.includes("KIS") ||
    s.includes("JKN") ||
    s.includes("BPJS")
  ) {
    return "PBI";
  }
  if (s.includes("PIUTANG")) return "Piutang";
  if (
    s.includes("ASURANSI") ||
    s.includes("ADMEDIKA") ||
    s.includes("INHEALTH")
  ) {
    return "Asuransi Lain";
  }
  return "";
}

function httpRequest(
  targetUrl: string,
  opts: {
    method?: "GET" | "POST";
    headers?: Record<string, string>;
    body?: string | null;
    timeoutMs?: number;
  } = {},
): Promise<HttpResp> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(targetUrl);
    const client = parsed.protocol === "https:" ? https : http;
    const headers: Record<string, string | number> = {
      "User-Agent": "IDIK-SIMRS-Client/1.0",
      ...(opts.headers || {}),
    };
    if (opts.body !== null && opts.body !== undefined) {
      headers["Content-Length"] = Buffer.byteLength(opts.body);
    }

    const req = client.request(
      {
        hostname: parsed.hostname,
        port: parsed.port || (parsed.protocol === "https:" ? 443 : 80),
        path: parsed.pathname + parsed.search,
        method: opts.method || "GET",
        headers,
        maxHeaderSize: SIMRS_MAX_HEADER_SIZE,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          const setCookies = (res.headers["set-cookie"] || []).map(
            (c) => c.split(";")[0],
          );
          resolve({
            statusCode: res.statusCode || 500,
            setCookies,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
      },
    );

    const timeoutMs = opts.timeoutMs ?? SIMRS_TIMEOUT_MS;
    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error(`Timeout menghubungi ${parsed.hostname}`));
    });
    req.on("error", reject);
    if (opts.body !== null && opts.body !== undefined) req.write(opts.body);
    req.end();
  });
}

async function loginSimrs(force = false): Promise<string[]> {
  const { baseUrl, username, password } = getConfig();
  if (!baseUrl || !username || !password) {
    throw new Error("Kredensial SIMRS History belum dikonfigurasi.");
  }

  const now = Date.now();
  if (!force && sessionState.cookies.length > 0 && sessionState.expiresAt > now) {
    return sessionState.cookies;
  }
  if (sessionState.loginPromise) return sessionState.loginPromise;

  sessionState.loginPromise = (async () => {
    try {
      let cookies: string[] = [];
      const init = await httpRequest(`${baseUrl}/`, {
        method: "GET",
        timeoutMs: 6000,
      });
      cookies = mergeCookies(cookies, init.setCookies);

      const form = `username=${encodeURIComponent(username)}&password=${encodeURIComponent(password)}`;
      const loginRes = await httpRequest(
        `${baseUrl}/index.php?c=c_login&m=verify`,
        {
          method: "POST",
          headers: {
            Cookie: cookies.join("; "),
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: form,
          timeoutMs: 7000,
        },
      );
      cookies = mergeCookies(cookies, loginRes.setCookies);

      const okLogin =
        /success\s*:\s*true/i.test(loginRes.body) ||
        /"success"\s*:\s*true/i.test(loginRes.body);
      if (!okLogin) {
        throw new Error("Login SIMRS History ditolak.");
      }

      sessionState.cookies = cookies;
      sessionState.expiresAt = Date.now() + SIMRS_SESSION_TTL_MS;
      return cookies;
    } finally {
      sessionState.loginPromise = null;
    }
  })();

  return sessionState.loginPromise;
}

async function simrsPostJson(
  endpointPath: string,
  paramsObj: Record<string, string | number>,
  retryAuth = true,
): Promise<Record<string, unknown>> {
  const { baseUrl } = getConfig();
  const cookies = await loginSimrs(false);
  const body = Object.entries(paramsObj)
    .map(
      ([k, v]) =>
        `${encodeURIComponent(k)}=${encodeURIComponent(String(v ?? ""))}`,
    )
    .join("&");

  const url = `${baseUrl}/${endpointPath.replace(/^\/+/, "")}`;
  const res = await httpRequest(url, {
    method: "POST",
    headers: {
      Cookie: cookies.join("; "),
      "Content-Type": "application/x-www-form-urlencoded",
      "X-Requested-With": "XMLHttpRequest",
    },
    body,
    timeoutMs: SIMRS_TIMEOUT_MS,
  });

  if (res.setCookies.length > 0) {
    sessionState.cookies = mergeCookies(sessionState.cookies, res.setCookies);
  }

  if (
    retryAuth &&
    (res.body.includes("c_login") || res.body.includes("<!DOCTYPE html"))
  ) {
    await loginSimrs(true);
    return simrsPostJson(endpointPath, paramsObj, false);
  }

  return parseExtJsJson(res.body);
}

export function isSimrsDataIncomplete(
  d: Partial<SimrsEnrichedPatient> | null | undefined,
): boolean {
  if (!d) return true;
  const hasHp = Boolean(cleanStr(d.no_hp || d.no_telp || d.noTelp));
  const hasBilling = Boolean(
    cleanStr(d.pembiayaan || d.cara_bayar || d.jenis_pasien),
  );
  const hasKelas = Boolean(cleanStr(d.kelas_terakhir));
  return !hasHp || !hasBilling || !hasKelas;
}

export async function fetchSimrsHistoryPatient(
  rawNoRm: string,
): Promise<{ found: boolean; data: SimrsEnrichedPatient | null }> {
  const norm = normalizeDigits(rawNoRm);
  if (!norm) return { found: false, data: null };

  const listJson = await simrsPostJson(
    "index.php/rekammedis/c_t_historypasien/get_action",
    { task: "LIST", query: norm, start: 0, limit: 10 },
  );

  const rows = Array.isArray(listJson.results)
    ? (listJson.results as Record<string, unknown>[])
    : [];
  const exactRow =
    rows.find((r) => normalizeDigits(r.pasien_norm) === norm) ||
    rows[0] ||
    null;

  if (!exactRow) return { found: false, data: null };

  const pasienId = cleanStr(exactRow.pasien_id);
  const pasienNorm = cleanStr(exactRow.pasien_norm) || norm;

  const [riRes, rjRes] = pasienId
    ? await Promise.all([
        simrsPostJson("index.php/rekammedis/c_t_historypasien/get_history_ri", {
          m_pasien_id: pasienId,
          m_pasien_norm: pasienNorm,
          start: 0,
          limit: 5,
        }).catch(() => ({ results: [] })),
        simrsPostJson("index.php/rekammedis/c_t_historypasien/get_history_rj", {
          m_pasien_id: pasienId,
          m_pasien_norm: pasienNorm,
          start: 0,
          limit: 3,
        }).catch(() => ({ results: [] })),
      ])
    : [{ results: [] }, { results: [] }];

  const riRows = Array.isArray(riRes.results)
    ? (riRes.results as Record<string, unknown>[])
    : [];
  const rjRows = Array.isArray(rjRes.results)
    ? (rjRes.results as Record<string, unknown>[])
    : [];

  const activeRi =
    riRows.find((r) => !cleanStr(r.kamarpasien_keluar)) || riRows[0] || null;
  const latestRj = rjRows[0] || null;

  const noHp = cleanStr(exactRow.pasien_nohp);
  const noTelp = cleanStr(exactRow.pasien_notelp);
  const rawBayar = cleanStr(
    activeRi?.m_bayar_id_nama ||
      latestRj?.m_bayar_id_nama ||
      exactRow.m_bayar_id_nama ||
      exactRow.m_jenispasien_id_nama,
  );
  const alamat = cleanStr(exactRow.pasien_alamat);
  const kota = cleanStr(exactRow.m_kota_id_nama);
  const alamatLengkap = [
    alamat,
    cleanStr(exactRow.m_kelurahan_id_nama),
    cleanStr(exactRow.m_kecamatan_id_nama),
    kota,
    cleanStr(exactRow.m_propinsi_id_nama),
  ]
    .filter(Boolean)
    .join(", ");

  return {
    found: true,
    data: {
      norm: normalizeDigits(exactRow.pasien_norm) || norm,
      norm_asli: cleanStr(exactRow.pasien_norm) || norm,
      nama: cleanStr(exactRow.pasien_nama),
      jenkel: cleanStr(exactRow.pasien_kelamin),
      tgl_lhr: cleanStr(exactRow.pasien_tanggallahir),
      alamat,
      kota,
      alamat_lengkap: alamatLengkap || alamat,
      no_hp: noHp,
      no_telp: noTelp,
      noTelp: noHp || noTelp,
      jenis_pasien: cleanStr(exactRow.m_jenispasien_id_nama),
      cara_bayar: rawBayar,
      pembiayaan: mapPembiayaan(rawBayar),
      kelas_terakhir: cleanStr(activeRi?.kelas_nama),
      dpjp: cleanStr(
        activeRi?.dokter_nama ||
          latestRj?.dokter_nama ||
          exactRow.prdokter_dokternama,
      ),
      source: "SIMRS_HISTORY",
    },
  };
}
