import type { Browser, BrowserContext } from "playwright";
import { config } from "../config.js";
import { ensureSimrsSession, launchSimrsBrowser, loginSimrsWeb } from "./login.js";

export type SimrsWebPasienRow = {
  pasien_id?: string | null;
  pasien_norm?: string | null;
  pasien_nama?: string | null;
  pasien_kelamin?: string | null;
  pasien_tanggallahir?: string | null;
  pasien_alamat?: string | null;
  pasien_notelp?: string | null;
  pasien_nohp?: string | null;
  kelurahan_nama?: string | null;
  kecamatan_nama?: string | null;
  kota_nama?: string | null;
  pasien_kota?: string | null;
  [key: string]: unknown;
};

export type NormalizedSimrsPasienFields = {
  noRM: string;
  nama: string;
  jenisKelamin: "L" | "P" | "";
  tanggalLahir: string;
  alamat: string;
  noHP: string;
};

const IDIK_PHONE_REGEX = /^(\+62|0)[0-9]{8,15}$/;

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

function isPlaceholder(val: unknown): boolean {
  const s = String(val ?? "").trim();
  if (!s) return true;
  if (/^[-—._/0]+$/.test(s)) return true;
  return false;
}

export function normalizeTanggalLahir(raw: unknown): string {
  const s = String(raw ?? "").trim();
  if (!s || s.startsWith("0000-00-00") || isPlaceholder(s)) return "";
  let ymd = "";
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
    ymd = s.slice(0, 10);
  } else {
    const m = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
    if (m) {
      ymd = `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
    }
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return "";
  const [y, mo, d] = ymd.split("-").map(Number);
  const maxYear = new Date().getFullYear();
  if (y < 1900 || y > maxYear || mo < 1 || mo > 12 || d < 1 || d > 31) {
    return "";
  }
  return ymd;
}

export function normalizePhoneForIdik(raw: unknown): string {
  const s = String(raw ?? "").trim();
  if (!s || isPlaceholder(s)) return "";
  // Jika ada beberapa nomor dipisah koma / slash / spasi panjang, ambil segmen pertama yang valid
  const segments = s.split(/[,;/|]+/).map((p) => p.trim()).filter(Boolean);
  for (const seg of segments) {
    const trimmed = seg.replace(/[\s().-]+/g, "");
    let candidate = trimmed;
    if (/^\+62/.test(candidate)) {
      candidate = `+62${candidate.slice(3).replace(/\D/g, "")}`;
    } else {
      const digits = candidate.replace(/\D/g, "");
      if (!digits) continue;
      if (digits.startsWith("62") && digits.length >= 10) {
        candidate = `+${digits}`;
      } else if (digits.startsWith("8") && digits.length >= 8) {
        candidate = `0${digits}`;
      } else if (digits.startsWith("0")) {
        candidate = digits;
      } else {
        continue;
      }
    }
    // Tolak nomor dummy / tidak valid di Indonesia (00..., 01..., 012345678..., 0812345678..., digit berulang)
    const digitsOnly = candidate.replace(/\D/g, "");
    if (
      /^0[01]/.test(digitsOnly) ||
      /^62[01]/.test(digitsOnly) ||
      /^0+$/.test(digitsOnly) ||
      /^(08|628)0{6,}$/.test(digitsOnly) ||
      /^(\d)\1{7,}$/.test(digitsOnly) ||
      /^(0|62)?12345678/.test(digitsOnly) ||
      /^(08|628)12345678/.test(digitsOnly)
    ) {
      continue;
    }
    if (IDIK_PHONE_REGEX.test(candidate)) {
      return candidate;
    }
  }
  return "";
}

export function normalizeAlamatFromSimrsRow(row: SimrsWebPasienRow): string {
  const base = String(row.pasien_alamat ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (isPlaceholder(base)) return "";

  const extras = [row.kelurahan_nama, row.kecamatan_nama, row.kota_nama ?? row.pasien_kota]
    .map((x) => String(x ?? "").trim())
    .filter((x) => x && !isPlaceholder(x));

  const lowerBase = base.toLowerCase();
  const parts = [base];
  for (const ex of extras) {
    if (!lowerBase.includes(ex.toLowerCase())) {
      parts.push(ex);
    }
  }
  return parts.join(", ");
}

export function normalizeSimrsWebPasienRow(
  row: SimrsWebPasienRow,
): NormalizedSimrsPasienFields {
  const jkRaw = String(row.pasien_kelamin ?? "").trim().toUpperCase();
  const jenisKelamin: "L" | "P" | "" =
    jkRaw.startsWith("P") || jkRaw === "W"
      ? "P"
      : jkRaw.startsWith("L")
        ? "L"
        : "";
  const noHP =
    normalizePhoneForIdik(row.pasien_nohp) ||
    normalizePhoneForIdik(row.pasien_notelp);

  return {
    noRM: String(row.pasien_norm ?? "").trim(),
    nama: String(row.pasien_nama ?? "").trim(),
    jenisKelamin,
    tanggalLahir: normalizeTanggalLahir(row.pasien_tanggallahir),
    alamat: normalizeAlamatFromSimrsRow(row),
    noHP,
  };
}

export class SimrsWebPasienClient {
  private browser: Browser | null = null;
  private context: BrowserContext | null = null;
  private endpoint: string;

  constructor() {
    this.endpoint =
      config.simrsWebUrl.replace(/\/?$/, "/") +
      "index.php/master/c_m_pasien/get_action";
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

  private async postSearch(
    form: Record<string, string>,
    allowRetry = true,
  ): Promise<SimrsWebPasienRow[] | null> {
    if (!this.context) throw new Error("SimrsWebPasienClient belum di-init");
    const res = await this.context.request.post(this.endpoint, {
      form,
      timeout: 15_000,
    });
    const text = await res.text();
    const parsed = parseExtJson(text);
    if (!parsed) {
      if (allowRetry && /Halaman Login|login/i.test(text)) {
        await this.relogin();
        return this.postSearch(form, false);
      }
      return null;
    }
    return Array.isArray(parsed.results)
      ? (parsed.results as SimrsWebPasienRow[])
      : [];
  }

  async findByNoRm(noRm: string): Promise<NormalizedSimrsPasienFields | null> {
    const clean = String(noRm ?? "").trim();
    const digits = normalizeDigits(clean);
    if (!clean || !digits) return null;

    const pickBest = (rows: SimrsWebPasienRow[] | null) => {
      if (!rows || rows.length === 0) return null;
      const exact = rows.find(
        (r) => String(r.pasien_norm ?? "").trim() === clean,
      );
      if (exact) return exact;
      const digitMatches = rows.filter((r) => {
        const rd = normalizeDigits(r.pasien_norm);
        return rd === digits || rd.replace(/^0+/, "") === digits.replace(/^0+/, "");
      });
      if (digitMatches.length === 1) return digitMatches[0];
      return null;
    };

    const searchRows = await this.postSearch({
      task: "SEARCH",
      pasien_norm: clean,
      start: "0",
      limit: "10",
    });
    let hit = pickBest(searchRows);

    if (!hit && digits !== clean) {
      const digitRows = await this.postSearch({
        task: "SEARCH",
        pasien_norm: digits,
        start: "0",
        limit: "10",
      });
      hit = pickBest(digitRows);
    }

    if (!hit) {
      const listRows = await this.postSearch({
        task: "LIST",
        query: clean,
        start: "0",
        limit: "10",
      });
      hit = pickBest(listRows);
    }

    return hit ? normalizeSimrsWebPasienRow(hit) : null;
  }

  async close(): Promise<void> {
    if (this.browser) {
      await this.browser.close().catch(() => undefined);
      this.browser = null;
      this.context = null;
    }
  }
}
