import type { Browser, BrowserContext } from "playwright";
import { config } from "../config.js";
import { ensureSimrsSession, launchSimrsBrowser, loginSimrsWeb } from "./login.js";

export type SimrsSepRow = {
  sep_id?: string | null;
  sep_no?: string | null;
  sep_tgl?: string | null;
  sep_layanan?: string | null;
  sep_pesertanorm?: string | null;
  sep_pesertanama?: string | null;
  sep_pesertajenis?: string | null;
  sep_pesertakelas?: string | null;
  sep_kelasdirawat?: string | null;
  sep_kelasdirawatkode?: string | null;
  sep_kelasnaikkelas?: string | null;
  sep_kelasnaikkelaskode?: string | null;
  [key: string]: unknown;
};

export type IdikJenisPembiayaan = "BPJS" | "NPBI" | "Umum" | "Asuransi";

export type ResolvedSepPembiayaan = {
  jenis: IdikJenisPembiayaan;
  kelasDigit: "1" | "2" | "3" | null;
  kelasPembiayaan: string;
  rawJenis: string;
  rawKelas: string;
  sepNo: string;
  sepTgl: string;
  sepLayanan: string;
};

function parseExtJson(text: string): Record<string, unknown> | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const unwrapped =
    trimmed.startsWith("(") && trimmed.endsWith(")")
      ? trimmed.slice(1, -1).trim()
      : trimmed;
  try {
    const parsed = JSON.parse(unwrapped);
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function normalizeDigits(val: unknown): string {
  return String(val ?? "").replace(/\D/g, "");
}

function rmMatches(a: unknown, b: string): boolean {
  const sa = String(a ?? "").trim();
  const sb = b.trim();
  if (!sa || !sb) return false;
  if (sa === sb) return true;
  const da = normalizeDigits(sa);
  const db = normalizeDigits(sb);
  if (!da || !db) return false;
  return da === db || da.replace(/^0+/, "") === db.replace(/^0+/, "");
}

export function parseSepJenis(raw: unknown): IdikJenisPembiayaan | null {
  const s = String(raw ?? "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, " ");
  if (!s || s === "-" || s === "—") return null;

  if (/\bNON[\s-]*PBI\b|\bNPBI\b/.test(s)) return "NPBI";
  if (/\bPBI\b|JAMKESMAS|PENERIMA BANTUAN/.test(s)) return "BPJS";
  if (/\b(PPU|PBPU|PEKERJA|MANDIRI|BP)\b/.test(s) && /BPJS|JKN/.test(s)) {
    return "NPBI";
  }
  if (/\bASURANSI\b/.test(s)) return "Asuransi";
  if (/\bUMUM\b|PRIBADI/.test(s)) return "Umum";
  if (/\bBPJS\b|\bJKN\b/.test(s)) return "BPJS";
  return null;
}

export function parseSepKelasDigit(raw: unknown): "1" | "2" | "3" | null {
  const s = String(raw ?? "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, " ");
  if (!s || s === "-" || s === "—") return null;
  if (/\bIII\b|\b3\b|KELAS\s*3|KELAS\s*III/.test(s)) return "3";
  if (/\bII\b|\b2\b|KELAS\s*2|KELAS\s*II/.test(s)) return "2";
  if (/\bI\b|\b1\b|KELAS\s*1|KELAS\s*I/.test(s)) return "1";
  return null;
}

function parseIsoDayMs(raw: unknown): number | null {
  const s = String(raw ?? "").trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const ms = Date.parse(`${s}T00:00:00Z`);
  return Number.isFinite(ms) ? ms : null;
}

function extractKelasFromRow(row: SimrsSepRow): "1" | "2" | "3" | null {
  const hak = parseSepKelasDigit(row.sep_pesertakelas);
  if (hak) return hak;
  const layanan = String(row.sep_layanan ?? "").trim().toUpperCase();
  // Pada Rawat Jalan (RJ), SIMRS kerap mengisi kelas dirawat default "Kelas 2" walau hak kelas berbeda.
  if (layanan === "RI") {
    return (
      parseSepKelasDigit(row.sep_kelasdirawatkode) ??
      parseSepKelasDigit(row.sep_kelasdirawat)
    );
  }
  return null;
}

export function resolveKelasPembiayaanFromSepRows(
  rows: SimrsSepRow[],
  tindakanTanggal?: string,
): ResolvedSepPembiayaan | null {
  const valid = rows
    .map((row) => ({
      row,
      jenis: parseSepJenis(row.sep_pesertajenis),
      kelas: extractKelasFromRow(row),
      layanan: String(row.sep_layanan ?? "").trim().toUpperCase(),
      dayMs: parseIsoDayMs(row.sep_tgl),
    }))
    .filter(
      (x): x is typeof x & { jenis: IdikJenisPembiayaan } => x.jenis !== null,
    );

  if (valid.length === 0) return null;

  const targetMs = parseIsoDayMs(tindakanTanggal);
  const DAY_MS = 86_400_000;

  const sorted = [...valid].sort((a, b) => {
    if (targetMs !== null) {
      const da = a.dayMs !== null ? Math.abs(a.dayMs - targetMs) / DAY_MS : 99999;
      const db = b.dayMs !== null ? Math.abs(b.dayMs - targetMs) / DAY_MS : 99999;
      const aNearRi = a.layanan === "RI" && da <= 14 ? 0 : 1;
      const bNearRi = b.layanan === "RI" && db <= 14 ? 0 : 1;
      if (aNearRi !== bNearRi) return aNearRi - bNearRi;
      if (Math.abs(da - db) > 0.5) return da - db;
    } else {
      const ta = a.dayMs ?? 0;
      const tb = b.dayMs ?? 0;
      if (ta !== tb) return tb - ta;
    }
    const aRi = a.layanan === "RI" ? 0 : 1;
    const bRi = b.layanan === "RI" ? 0 : 1;
    if (aRi !== bRi) return aRi - bRi;
    const aHasK = a.kelas ? 0 : 1;
    const bHasK = b.kelas ? 0 : 1;
    return aHasK - bHasK;
  });

  const chosen = sorted[0]!;
  let kelasDigit: "1" | "2" | "3" | null =
    chosen.jenis === "BPJS" ? "3" : chosen.kelas;

  if (!kelasDigit && chosen.jenis !== "BPJS") {
    const sameJenisWithKelas = sorted.find(
      (x) => x.jenis === chosen.jenis && x.kelas !== null,
    );
    const anyWithKelas = sorted.find((x) => x.kelas !== null);
    kelasDigit = (sameJenisWithKelas ?? anyWithKelas)?.kelas ?? null;
  }

  const kelasPembiayaan = kelasDigit
    ? `${chosen.jenis} - ${kelasDigit}`
    : chosen.jenis;

  return {
    jenis: chosen.jenis,
    kelasDigit,
    kelasPembiayaan,
    rawJenis: String(chosen.row.sep_pesertajenis ?? "").trim(),
    rawKelas: String(
      chosen.row.sep_pesertakelas ||
        chosen.row.sep_kelasdirawat ||
        "",
    ).trim(),
    sepNo: String(chosen.row.sep_no ?? "").trim(),
    sepTgl: String(chosen.row.sep_tgl ?? "").trim(),
    sepLayanan: chosen.layanan,
  };
}

export class SimrsWebSepClient {
  private browser: Browser | null = null;
  private context: BrowserContext | null = null;
  private primaryEndpoint: string;
  private fallbackEndpoint: string;
  private cache = new Map<string, SimrsSepRow[]>();
  private inflight = new Map<string, Promise<SimrsSepRow[]>>();

  constructor() {
    const base = config.simrsWebUrl.replace(/\/?$/, "/");
    this.primaryEndpoint = `${base}index.php/bpjs/c_t_sep_v1_2/get_action`;
    this.fallbackEndpoint = `${base}index.php/bpjs/c_t_sep/get_action`;
  }

  async init(): Promise<void> {
    await ensureSimrsSession({ headless: true });
    const launched = await launchSimrsBrowser({
      useStorage: true,
      headless: true,
    });
    this.browser = launched.browser;
    this.context = launched.context;
  }

  private async relogin(): Promise<void> {
    await this.close();
    await loginSimrsWeb({ headless: true });
    const launched = await launchSimrsBrowser({
      useStorage: true,
      headless: true,
    });
    this.browser = launched.browser;
    this.context = launched.context;
  }

  private async postList(
    endpoint: string,
    query: string,
    allowRetry = true,
  ): Promise<SimrsSepRow[] | null> {
    if (!this.context) throw new Error("SimrsWebSepClient belum di-init");
    const res = await this.context.request.post(endpoint, {
      form: { task: "LIST", query, start: "0", limit: "30" },
      timeout: 20_000,
    });
    const text = await res.text();
    const parsed = parseExtJson(text);
    if (!parsed) {
      if (allowRetry && /Halaman Login|login/i.test(text)) {
        await this.relogin();
        return this.postList(endpoint, query, false);
      }
      return null;
    }
    return Array.isArray(parsed.results)
      ? (parsed.results as SimrsSepRow[])
      : [];
  }

  async listSepByNoRm(noRm: string): Promise<SimrsSepRow[]> {
    const clean = String(noRm ?? "").trim();
    const digits = normalizeDigits(clean);
    if (!clean || !digits) return [];

    const cacheKey = digits.replace(/^0+/, "") || digits;
    const cached = this.cache.get(cacheKey);
    if (cached) return cached;

    const existing = this.inflight.get(cacheKey);
    if (existing) return existing;

    const job = (async () => {
      let rows = await this.postList(this.primaryEndpoint, clean);
      let matched = (rows ?? []).filter((r) => rmMatches(r.sep_pesertanorm, clean));

      if (matched.length === 0 && digits !== clean) {
        rows = await this.postList(this.primaryEndpoint, digits);
        matched = (rows ?? []).filter((r) => rmMatches(r.sep_pesertanorm, clean));
      }

      if (matched.length === 0) {
        const fbRows = await this.postList(this.fallbackEndpoint, clean).catch(
          () => null,
        );
        matched = (fbRows ?? []).filter((r) => rmMatches(r.sep_pesertanorm, clean));
      }

      this.cache.set(cacheKey, matched);
      return matched;
    })().finally(() => {
      this.inflight.delete(cacheKey);
    });

    this.inflight.set(cacheKey, job);
    return job;
  }

  async resolveForTindakan(
    noRm: string,
    tindakanTanggal?: string,
  ): Promise<ResolvedSepPembiayaan | null> {
    const rows = await this.listSepByNoRm(noRm);
    return resolveKelasPembiayaanFromSepRows(rows, tindakanTanggal);
  }

  async close(): Promise<void> {
    try {
      await this.browser?.close();
    } catch {
      /* ignore */
    }
    this.browser = null;
    this.context = null;
  }
}
