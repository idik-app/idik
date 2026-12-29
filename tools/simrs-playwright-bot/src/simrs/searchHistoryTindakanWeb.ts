import type { Browser, BrowserContext } from "playwright";
import { config } from "../config.js";
import { ensureSimrsSession, launchSimrsBrowser, loginSimrsWeb } from "./login.js";

export type SimrsHistoryPasienRow = {
  pasien_id?: string | number | null;
  pasien_norm?: string | null;
  pasien_nama?: string | null;
  [key: string]: unknown;
};

export type SimrsHistoryRiRow = {
  pendaftaran_id?: string | number | null;
  kamarpasien_id?: string | number | null;
  kamarpasien_masuk?: string | null;
  kamarpasien_keluar?: string | null;
  ruang_nama?: string | null;
  kelas_nama?: string | null;
  pendaftaran_no?: string | null;
  dokter_nama?: string | null;
  [key: string]: unknown;
};

export type SimrsHistoryTindakanRow = {
  tindakanpasien_id?: string | number | null;
  tindakan_nama?: string | null;
  dokter_nama?: string | null;
  urllink1?: string | null;
  urllink2?: string | null;
  [key: string]: unknown;
};

export type ResolvedHistoryAccession =
  | {
      status: "ok";
      accessionNo: string;
      tindakanNama: string;
      dokterNama: string;
      pendaftaranId: string;
      pendaftaranNo: string;
      kamarPasienId: string;
      masukTanggal: string;
      hasPacsLink: boolean;
      candidateCount: number;
    }
  | {
      status: "no_pasien";
    }
  | {
      status: "no_cathlab";
      riCount: number;
    }
  | {
      status: "no_tindakan";
      pendaftaranId: string;
      pendaftaranNo: string;
      kamarPasienId: string;
      masukTanggal: string;
    };

function parseExtJson(text: string): Record<string, unknown> | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const unwrapped =
    trimmed.startsWith("(") && trimmed.endsWith(")")
      ? trimmed.slice(1, -1).trim()
      : trimmed;
  try {
    const parsed = JSON.parse(unwrapped) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

function normDigits(s: unknown): string {
  return String(s ?? "").replace(/\D/g, "");
}

function toIsoDateOnly(val: unknown): string {
  const s = String(val ?? "").trim();
  if (!s) return "";
  const iso = s.match(/^(\d{4}-\d{2}-\d{2})/);
  if (iso) return iso[1]!;
  const dmy = s.match(/^(\d{2})-(\d{2})-(\d{4})/);
  if (dmy) return `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
  return "";
}

function dateDiffDays(isoA: string, isoB: string): number {
  if (!isoA || !isoB) return Number.POSITIVE_INFINITY;
  const ta = Date.parse(`${isoA}T00:00:00Z`);
  const tb = Date.parse(`${isoB}T00:00:00Z`);
  if (!Number.isFinite(ta) || !Number.isFinite(tb)) return Number.POSITIVE_INFINITY;
  return Math.abs(ta - tb) / 86_400_000;
}

function tokenizeAlpha(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((w) => w.length >= 2 && !/^(dr|sp|jp|fi|fiha|fapsc|fapsic|fascc|fsc|faps|fina|biomed)$/.test(w));
}

export function pickCathlabHistoryRiRow(
  rows: SimrsHistoryRiRow[],
  tindakanTanggal?: string,
  maxDateDiffDays = 7,
): SimrsHistoryRiRow | null {
  const cathRows = rows.filter((r) => /cath\s*lab/i.test(String(r.ruang_nama ?? "")));
  if (cathRows.length === 0) return null;

  const targetDate = toIsoDateOnly(tindakanTanggal);
  if (!targetDate) {
    return cathRows.length === 1 ? cathRows[0]! : null;
  }

  let best: SimrsHistoryRiRow | null = null;
  let bestDiff = Number.POSITIVE_INFINITY;

  for (const row of cathRows) {
    const masukDate = toIsoDateOnly(row.kamarpasien_masuk);
    const diff = dateDiffDays(masukDate, targetDate);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = row;
    }
  }

  if (!best || bestDiff > maxDateDiffDays) return null;
  return best;
}

export function pickBestHistoryTindakanRow(
  rows: SimrsHistoryTindakanRow[],
  idikTindakan?: string,
  idikDokter?: string,
): SimrsHistoryTindakanRow | null {
  const valid = rows.filter((r) => String(r.tindakanpasien_id ?? "").trim() !== "");
  if (valid.length === 0) return null;
  if (valid.length === 1) return valid[0]!;

  const tindTokens = new Set(tokenizeAlpha(String(idikTindakan ?? "")));
  const dokTokens = new Set(tokenizeAlpha(String(idikDokter ?? "")));

  let best = valid[0]!;
  let bestScore = -1;

  for (const row of valid) {
    let score = 0;
    const nama = String(row.tindakan_nama ?? "");
    const dokter = String(row.dokter_nama ?? "");
    const hasUrl = Boolean(String(row.urllink1 ?? "").trim() || String(row.urllink2 ?? "").trim());

    if (hasUrl) score += 40;
    if (!/konsultasi|visite|anestesi|anastesi|ekg|ecg|administrasi|sewa/i.test(nama)) {
      score += 25;
    }

    if (tindTokens.size > 0) {
      const rowTindTokens = tokenizeAlpha(nama);
      let hit = 0;
      for (const tok of rowTindTokens) {
        if (tindTokens.has(tok)) hit++;
      }
      if (hit > 0) score += Math.min(20, hit * 10);
      if ((tindTokens.has("ppci") || tindTokens.has("pci")) && /ptca|pci|stent/i.test(nama)) {
        score += 15;
      }
    }

    if (dokTokens.size > 0) {
      const rowDokTokens = tokenizeAlpha(dokter);
      for (const tok of rowDokTokens) {
        if (tok.length >= 4 && dokTokens.has(tok)) {
          score += 10;
          break;
        }
      }
    }

    if (score > bestScore) {
      bestScore = score;
      best = row;
    }
  }

  return best;
}

export class SimrsWebHistoryTindakanClient {
  private browser: Browser | null = null;
  private context: BrowserContext | null = null;
  private actionEndpoint: string;
  private historyRiEndpoint: string;
  private pasienCache = new Map<string, SimrsHistoryPasienRow | null>();
  private pasienInflight = new Map<string, Promise<SimrsHistoryPasienRow | null>>();
  private riCache = new Map<string, SimrsHistoryRiRow[]>();
  private riInflight = new Map<string, Promise<SimrsHistoryRiRow[]>>();
  private tindakanCache = new Map<string, SimrsHistoryTindakanRow[]>();
  private tindakanInflight = new Map<string, Promise<SimrsHistoryTindakanRow[]>>();

  constructor() {
    const base = config.simrsWebUrl.replace(/\/?$/, "/");
    this.actionEndpoint = `${base}index.php/rekammedis/c_t_historypasien/get_action`;
    this.historyRiEndpoint = `${base}index.php/rekammedis/c_t_historypasien/get_history_ri`;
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

  private async postJson(
    url: string,
    form: Record<string, string>,
    allowRetry = true,
  ): Promise<Record<string, unknown> | null> {
    if (!this.context) throw new Error("SimrsWebHistoryTindakanClient belum di-init");
    const res = await this.context.request.post(url, {
      form,
      timeout: 20_000,
    });
    const text = await res.text();
    const parsed = parseExtJson(text);
    if (!parsed) {
      if (allowRetry && /Halaman Login|login/i.test(text)) {
        await this.relogin();
        return this.postJson(url, form, false);
      }
      return null;
    }
    return parsed;
  }

  async findPasienByNoRm(noRm: string): Promise<SimrsHistoryPasienRow | null> {
    const key = normDigits(noRm);
    if (!key) return null;
    if (this.pasienCache.has(key)) return this.pasienCache.get(key) ?? null;

    const existing = this.pasienInflight.get(key);
    if (existing) return existing;

    const job = this.postJson(this.actionEndpoint, {
      task: "LIST",
      query: key,
      start: "0",
      limit: "15",
    })
      .then((parsed) => {
        const list = Array.isArray(parsed?.results)
          ? (parsed.results as SimrsHistoryPasienRow[])
          : [];
        const match =
          list.find((r) => normDigits(r.pasien_norm) === key) ?? null;
        this.pasienCache.set(key, match);
        return match;
      })
      .finally(() => {
        this.pasienInflight.delete(key);
      });

    this.pasienInflight.set(key, job);
    return job;
  }

  async listHistoryRi(
    pasienId: string,
    pasienNorm: string,
  ): Promise<SimrsHistoryRiRow[]> {
    const key = `${pasienId}:${normDigits(pasienNorm)}`;
    if (!pasienId) return [];

    const cached = this.riCache.get(key);
    if (cached) return cached;

    const existing = this.riInflight.get(key);
    if (existing) return existing;

    const job = this.postJson(this.historyRiEndpoint, {
      start: "0",
      limit: "200",
      m_pasien_id: pasienId,
      m_pasien_norm: pasienNorm,
    })
      .then((parsed) => {
        const list = Array.isArray(parsed?.results)
          ? (parsed.results as SimrsHistoryRiRow[])
          : [];
        this.riCache.set(key, list);
        return list;
      })
      .finally(() => {
        this.riInflight.delete(key);
      });

    this.riInflight.set(key, job);
    return job;
  }

  async listDetailTindakan(
    pendaftaranId: string,
    kamarPasienId: string,
  ): Promise<SimrsHistoryTindakanRow[]> {
    const pId = String(pendaftaranId ?? "").trim();
    const kId = String(kamarPasienId ?? "").trim();
    if (!pId || !kId) return [];

    const key = `${pId}:${kId}`;
    const cached = this.tindakanCache.get(key);
    if (cached) return cached;

    const existing = this.tindakanInflight.get(key);
    if (existing) return existing;

    const job = this.postJson(this.actionEndpoint, {
      task: "LIST_DETAIL_TINDAKAN",
      start: "0",
      limit: "100",
      pendaftaran_id: pId,
      kamarpasien_id: kId,
    })
      .then((parsed) => {
        const list = Array.isArray(parsed?.results)
          ? (parsed.results as SimrsHistoryTindakanRow[])
          : [];
        this.tindakanCache.set(key, list);
        return list;
      })
      .finally(() => {
        this.tindakanInflight.delete(key);
      });

    this.tindakanInflight.set(key, job);
    return job;
  }

  async resolveAccessionForTindakan(
    noRm: string,
    tindakanTanggal?: string,
    opts?: { idikTindakan?: string; idikDokter?: string; maxDateDiffDays?: number },
  ): Promise<ResolvedHistoryAccession> {
    const pasien = await this.findPasienByNoRm(noRm);
    if (!pasien || !String(pasien.pasien_id ?? "").trim()) {
      return { status: "no_pasien" };
    }

    const pasienId = String(pasien.pasien_id).trim();
    const pasienNorm = String(pasien.pasien_norm ?? normDigits(noRm)).trim();
    const riRows = await this.listHistoryRi(pasienId, pasienNorm);
    const cath = pickCathlabHistoryRiRow(
      riRows,
      tindakanTanggal,
      opts?.maxDateDiffDays ?? 7,
    );
    if (!cath) {
      return { status: "no_cathlab", riCount: riRows.length };
    }

    const pendaftaranId = String(cath.pendaftaran_id ?? "").trim();
    const kamarPasienId = String(cath.kamarpasien_id ?? "").trim();
    const pendaftaranNo = String(cath.pendaftaran_no ?? "").trim();
    const masukTanggal = toIsoDateOnly(cath.kamarpasien_masuk);

    const detailRows = await this.listDetailTindakan(pendaftaranId, kamarPasienId);
    const picked = pickBestHistoryTindakanRow(
      detailRows,
      opts?.idikTindakan,
      opts?.idikDokter,
    );
    if (!picked) {
      return {
        status: "no_tindakan",
        pendaftaranId,
        pendaftaranNo,
        kamarPasienId,
        masukTanggal,
      };
    }

    const accessionNo = String(picked.tindakanpasien_id ?? "").trim();
    const hasPacsLink = Boolean(
      String(picked.urllink1 ?? "").trim() || String(picked.urllink2 ?? "").trim(),
    );

    return {
      status: "ok",
      accessionNo,
      tindakanNama: String(picked.tindakan_nama ?? "").trim(),
      dokterNama: String(picked.dokter_nama ?? "").trim(),
      pendaftaranId,
      pendaftaranNo,
      kamarPasienId,
      masukTanggal,
      hasPacsLink,
      candidateCount: detailRows.length,
    };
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
