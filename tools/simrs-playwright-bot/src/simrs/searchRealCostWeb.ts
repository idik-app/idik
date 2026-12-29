import type { Browser, BrowserContext } from "playwright";
import { config } from "../config.js";
import { ensureSimrsSession, launchSimrsBrowser, loginSimrsWeb } from "./login.js";

export type SimrsRealCostRow = {
  pendaftaran_id?: string | number | null;
  pendaftaran_no?: string | null;
  pendaftaran_mrs?: string | null;
  pendaftaran_krs?: string | null;
  pasien_nama?: string | null;
  pasien_norm?: string | null;
  m_unit_id_nama?: string | null;
  m_bayar_id_nama?: string | null;
  status_billing?: string | null;
  kondisi_nama?: string | null;
  [key: string]: unknown;
};

export type ParsedRealCostTarif = {
  totalRp: number | null;
  totalRaw: string;
  ruangDetails: Array<{ ruang: string; kelas: string; biayaRaw: string }>;
};

export type SimrsKamarDetailRow = {
  kamarpasien_id?: string | number | null;
  t_pendaftaran_id?: string | number | null;
  kamarpasien_ruang_nama?: string | null;
  kamarpasien_kelas_nama?: string | null;
  kamarpasien_masuk?: string | null;
  kamarpasien_keluar?: string | null;
  kamarpasien_masuk_tanggal?: string | null;
  kamarpasien_masuk_waktu?: string | null;
  kamarpasien_keluar_tanggal?: string | null;
  kamarpasien_keluar_waktu?: string | null;
  kamarpasien_status?: string | null;
  [key: string]: unknown;
};

export type SimrsFarmasiDetailRow = {
  jualdet_id?: string | number | null;
  jual_id?: string | number | null;
  jual_no?: string | null;
  jual_tanggal?: string | null;
  barang_nama?: string | null;
  barang_satuan?: string | null;
  barang_jumlah?: string | number | null;
  barang_harga?: string | number | null;
  barang_subtotal?: string | number | null;
  [key: string]: unknown;
};

export type CathlabFarmasiResult = {
  status: "ok" | "no_cathlab_room" | "zero_or_empty";
  totalRp: number | null;
  itemCount: number;
  kamarPasienId: string;
  ruangNama: string;
  masukTanggal: string;
  statusKamar: string;
};

export type ResolvedRealCostFields = {
  pendaftaranId: string;
  pendaftaranNo: string;
  tanggalMrs: string;
  tanggalKrs: string;
  isDischarged: boolean;
  statusBilling: string;
  kondisiKeluar: string;
  krs: {
    status: "skipped" | "ok" | "belum_krs" | "zero_or_empty";
    totalRp: number | null;
    totalRaw: string;
    ruangSummary: string;
  };
  consumable: {
    status: "skipped" | "ok" | "no_cathlab_room" | "zero_or_empty";
    totalRp: number | null;
    itemCount: number;
    kamarPasienId: string;
    ruangNama: string;
    masukTanggal: string;
  };
};

export type ResolvedRealCost =
  | {
      status: "ok";
      totalRp: number;
      totalRaw: string;
      pendaftaranId: string;
      pendaftaranNo: string;
      tanggalMrs: string;
      tanggalKrs: string;
      statusBilling: string;
      kondisiKeluar: string;
      ruangSummary: string;
      isDischarged: boolean;
    }
  | {
      status: "belum_krs";
      pendaftaranId: string;
      pendaftaranNo: string;
      tanggalMrs: string;
      statusBilling: string;
    }
  | {
      status: "zero_or_empty";
      pendaftaranId: string;
      pendaftaranNo: string;
      tanggalMrs: string;
      tanggalKrs: string;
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

function parseIsoDayMs(raw: unknown): number | null {
  const s = String(raw ?? "").trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  if (s === "0000-00-00") return null;
  const ms = Date.parse(`${s}T00:00:00Z`);
  return Number.isFinite(ms) ? ms : null;
}

function stripTags(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseRupiahInteger(raw: string): number | null {
  const cleaned = raw
    .trim()
    .replace(/^rp\.?\s*/i, "")
    .replace(/,\d{1,2}\s*$/, "")
    .replace(/\D/g, "");
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

export function parseRealCostTarifHtml(html: string): ParsedRealCostTarif {
  const ruangDetails: Array<{ ruang: string; kelas: string; biayaRaw: string }> = [];

  // SIMRS PHP terkadang menutup baris ruang dengan </td></td> tanpa </tr>.
  const roomRegex =
    /<tr[^>]*>\s*<td(?![^>]*colspan)[^>]*>([\s\S]*?)<\/td>\s*<td[^>]*>([\s\S]*?)<\/td>\s*<td[^>]*>([\s\S]*?)<\/td>/gi;
  for (const m of html.matchAll(roomRegex)) {
    const ruang = stripTags(m[1] ?? "");
    const kelas = stripTags(m[2] ?? "");
    const biayaRaw = stripTags(m[3] ?? "");
    if (!ruang || /^ruang$/i.test(ruang) || /^total$/i.test(ruang)) continue;
    ruangDetails.push({ ruang, kelas, biayaRaw });
  }

  const totalRowMatch = html.match(
    /<tr[^>]*>\s*<td[^>]*>\s*(?:<[^>]+>\s*)*Total(?:\s*<[^>]+>)*\s*<\/td>\s*<td[^>]*>([\s\S]*?)<\/td>/i,
  );
  const totalRaw = totalRowMatch ? stripTags(totalRowMatch[1] ?? "") : "";
  const totalRp = totalRaw ? parseRupiahInteger(totalRaw) : null;

  return { totalRp, totalRaw, ruangDetails };
}

export function pickRealCostRegistration(
  rows: SimrsRealCostRow[],
  tindakanTanggal?: string,
): SimrsRealCostRow | null {
  if (rows.length === 0) return null;
  const targetMs = parseIsoDayMs(tindakanTanggal);
  const DAY_MS = 86_400_000;

  if (targetMs === null) {
    return (
      [...rows].sort((a, b) => {
        const ma = parseIsoDayMs(a.pendaftaran_mrs) ?? 0;
        const mb = parseIsoDayMs(b.pendaftaran_mrs) ?? 0;
        return mb - ma;
      })[0] ?? null
    );
  }

  type Scored = {
    row: SimrsRealCostRow;
    tier: number;
    distDays: number;
    mrsMs: number;
  };
  const candidates: Scored[] = [];

  for (const row of rows) {
    const mrsMs = parseIsoDayMs(row.pendaftaran_mrs);
    if (mrsMs === null) continue;
    const krsMs = parseIsoDayMs(row.pendaftaran_krs);

    if (krsMs !== null) {
      if (targetMs >= mrsMs && targetMs <= krsMs) {
        candidates.push({
          row,
          tier: 0,
          distDays: Math.abs(targetMs - mrsMs) / DAY_MS,
          mrsMs,
        });
        continue;
      }
      if (targetMs >= mrsMs - DAY_MS && targetMs <= krsMs + DAY_MS) {
        candidates.push({
          row,
          tier: 1,
          distDays:
            Math.min(Math.abs(targetMs - mrsMs), Math.abs(targetMs - krsMs)) /
            DAY_MS,
          mrsMs,
        });
        continue;
      }
      const distDays =
        Math.min(Math.abs(targetMs - mrsMs), Math.abs(targetMs - krsMs)) /
        DAY_MS;
      if (distDays <= 7) {
        candidates.push({ row, tier: 3, distDays, mrsMs });
      }
    } else {
      const diffFromMrs = (targetMs - mrsMs) / DAY_MS;
      if (diffFromMrs >= -1 && diffFromMrs <= 30) {
        candidates.push({
          row,
          tier: 2,
          distDays: Math.abs(diffFromMrs),
          mrsMs,
        });
      }
    }
  }

  if (candidates.length === 0) return null;

  candidates.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier;
    if (Math.abs(a.distDays - b.distDays) > 0.01) return a.distDays - b.distDays;
    return b.mrsMs - a.mrsMs;
  });

  return candidates[0]!.row;
}

export function pickCathlabKamarRow(
  kamars: SimrsKamarDetailRow[],
  tindakanTanggal?: string,
): SimrsKamarDetailRow | null {
  const cathlabs = kamars.filter((k) =>
    /cath\s*lab/i.test(String(k.kamarpasien_ruang_nama ?? "").trim()),
  );
  if (cathlabs.length === 0) return null;
  if (cathlabs.length === 1) return cathlabs[0]!;

  const targetMs = parseIsoDayMs(tindakanTanggal);
  if (targetMs === null) return cathlabs[0]!;

  const scored = cathlabs.map((row) => {
    const dayRaw =
      String(row.kamarpasien_masuk_tanggal ?? "").trim() ||
      String(row.kamarpasien_masuk ?? "").trim().slice(0, 10);
    const ms = parseIsoDayMs(dayRaw);
    return {
      row,
      dist: ms !== null ? Math.abs(ms - targetMs) : Number.MAX_SAFE_INTEGER,
    };
  });
  scored.sort((a, b) => a.dist - b.dist);
  return scored[0]!.row;
}

export function computeFarmasiTotalFloor(rows: SimrsFarmasiDetailRow[]): number {
  let sum = 0;
  for (const r of rows) {
    const v = parseFloat(String(r.barang_subtotal ?? "0"));
    if (Number.isFinite(v)) sum += v;
  }
  return Math.floor(sum);
}

export class SimrsWebRealCostClient {
  private browser: Browser | null = null;
  private context: BrowserContext | null = null;
  private listEndpoint: string;
  private tarifEndpoint: string;
  private listCache = new Map<string, SimrsRealCostRow[]>();
  private listInflight = new Map<string, Promise<SimrsRealCostRow[]>>();
  private tarifCache = new Map<string, ParsedRealCostTarif>();
  private tarifInflight = new Map<string, Promise<ParsedRealCostTarif>>();
  private kamarCache = new Map<string, SimrsKamarDetailRow[]>();
  private kamarInflight = new Map<string, Promise<SimrsKamarDetailRow[]>>();
  private farmasiCache = new Map<string, SimrsFarmasiDetailRow[]>();
  private farmasiInflight = new Map<string, Promise<SimrsFarmasiDetailRow[]>>();

  constructor() {
    const base = config.simrsWebUrl.replace(/\/?$/, "/");
    this.listEndpoint = `${base}index.php/rawatinap/c_t_kasir_admedika/get_action`;
    this.tarifEndpoint = `${base}index.php/rawatinap/c_t_kasir_admedika/getTarifTotal`;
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
    query: string,
    allowRetry = true,
  ): Promise<SimrsRealCostRow[]> {
    if (!this.context) throw new Error("SimrsWebRealCostClient belum di-init");
    const res = await this.context.request.post(this.listEndpoint, {
      form: { task: "LIST", query, start: "0", limit: "30" },
      timeout: 20_000,
    });
    const text = await res.text();
    const parsed = parseExtJson(text);
    if (!parsed) {
      if (allowRetry && /Halaman Login|login/i.test(text)) {
        await this.relogin();
        return this.postList(query, false);
      }
      return [];
    }
    return Array.isArray(parsed.results)
      ? (parsed.results as SimrsRealCostRow[])
      : [];
  }

  private async postTarifTotal(
    pendaftaranId: string,
    allowRetry = true,
  ): Promise<ParsedRealCostTarif> {
    if (!this.context) throw new Error("SimrsWebRealCostClient belum di-init");
    const res = await this.context.request.post(this.tarifEndpoint, {
      form: { pendaftaran_id: pendaftaranId },
      timeout: 20_000,
    });
    const html = await res.text();
    if (allowRetry && /Halaman Login|login/i.test(html) && !/bordered_table/i.test(html)) {
      await this.relogin();
      return this.postTarifTotal(pendaftaranId, false);
    }
    return parseRealCostTarifHtml(html);
  }

  private async postDetailKamar(
    pendaftaranId: string,
    allowRetry = true,
  ): Promise<SimrsKamarDetailRow[]> {
    if (!this.context) throw new Error("SimrsWebRealCostClient belum di-init");
    const res = await this.context.request.post(this.listEndpoint, {
      form: { task: "LIST_DETAIL_KAMAR", pendaftaran_id: pendaftaranId },
      timeout: 20_000,
    });
    const text = await res.text();
    const parsed = parseExtJson(text);
    if (!parsed) {
      if (allowRetry && /Halaman Login|login/i.test(text)) {
        await this.relogin();
        return this.postDetailKamar(pendaftaranId, false);
      }
      return [];
    }
    return Array.isArray(parsed.results)
      ? (parsed.results as SimrsKamarDetailRow[])
      : [];
  }

  private async postDetailFarmasi(
    pendaftaranId: string,
    kamarPasienId: string,
    allowRetry = true,
  ): Promise<SimrsFarmasiDetailRow[]> {
    if (!this.context) throw new Error("SimrsWebRealCostClient belum di-init");
    const res = await this.context.request.post(this.listEndpoint, {
      form: {
        task: "LIST_DETAIL_FARMASI",
        start: "0",
        limit: "1000",
        pendaftaran_id: pendaftaranId,
        kamarpasien_id: kamarPasienId,
      },
      timeout: 20_000,
    });
    const text = await res.text();
    const parsed = parseExtJson(text);
    if (!parsed) {
      if (allowRetry && /Halaman Login|login/i.test(text)) {
        await this.relogin();
        return this.postDetailFarmasi(pendaftaranId, kamarPasienId, false);
      }
      return [];
    }
    return Array.isArray(parsed.results)
      ? (parsed.results as SimrsFarmasiDetailRow[])
      : [];
  }

  async listRegistrationsByNoRm(noRm: string): Promise<SimrsRealCostRow[]> {
    const clean = String(noRm ?? "").trim();
    const digits = normalizeDigits(clean);
    if (!clean || !digits) return [];

    const cacheKey = digits.replace(/^0+/, "") || digits;
    const cached = this.listCache.get(cacheKey);
    if (cached) return cached;

    const existing = this.listInflight.get(cacheKey);
    if (existing) return existing;

    const job = (async () => {
      const queries = Array.from(new Set([clean, digits, cacheKey]));
      for (const q of queries) {
        const rows = await this.postList(q);
        const exact = rows.filter((r) => rmMatches(r.pasien_norm, clean));
        if (exact.length > 0) {
          this.listCache.set(cacheKey, exact);
          return exact;
        }
      }
      this.listCache.set(cacheKey, []);
      return [];
    })().finally(() => {
      this.listInflight.delete(cacheKey);
    });

    this.listInflight.set(cacheKey, job);
    return job;
  }

  async getTarifTotal(pendaftaranId: string): Promise<ParsedRealCostTarif> {
    const key = String(pendaftaranId ?? "").trim();
    if (!key) return { totalRp: null, totalRaw: "", ruangDetails: [] };

    const cached = this.tarifCache.get(key);
    if (cached) return cached;

    const existing = this.tarifInflight.get(key);
    if (existing) return existing;

    const job = this.postTarifTotal(key)
      .then((res) => {
        this.tarifCache.set(key, res);
        return res;
      })
      .finally(() => {
        this.tarifInflight.delete(key);
      });

    this.tarifInflight.set(key, job);
    return job;
  }

  async listDetailKamar(pendaftaranId: string): Promise<SimrsKamarDetailRow[]> {
    const key = String(pendaftaranId ?? "").trim();
    if (!key) return [];

    const cached = this.kamarCache.get(key);
    if (cached) return cached;

    const existing = this.kamarInflight.get(key);
    if (existing) return existing;

    const job = this.postDetailKamar(key)
      .then((res) => {
        this.kamarCache.set(key, res);
        return res;
      })
      .finally(() => {
        this.kamarInflight.delete(key);
      });

    this.kamarInflight.set(key, job);
    return job;
  }

  async listDetailFarmasi(
    pendaftaranId: string,
    kamarPasienId: string,
  ): Promise<SimrsFarmasiDetailRow[]> {
    const pId = String(pendaftaranId ?? "").trim();
    const kId = String(kamarPasienId ?? "").trim();
    if (!pId || !kId) return [];

    const key = `${pId}:${kId}`;
    const cached = this.farmasiCache.get(key);
    if (cached) return cached;

    const existing = this.farmasiInflight.get(key);
    if (existing) return existing;

    const job = this.postDetailFarmasi(pId, kId)
      .then((res) => {
        this.farmasiCache.set(key, res);
        return res;
      })
      .finally(() => {
        this.farmasiInflight.delete(key);
      });

    this.farmasiInflight.set(key, job);
    return job;
  }

  async getCathlabFarmasi(
    pendaftaranId: string,
    tindakanTanggal?: string,
  ): Promise<CathlabFarmasiResult> {
    const kamars = await this.listDetailKamar(pendaftaranId);
    const cathlab = pickCathlabKamarRow(kamars, tindakanTanggal);
    if (!cathlab) {
      return {
        status: "no_cathlab_room",
        totalRp: null,
        itemCount: 0,
        kamarPasienId: "",
        ruangNama: "",
        masukTanggal: "",
        statusKamar: "",
      };
    }

    const kamarPasienId = String(cathlab.kamarpasien_id ?? "").trim();
    const ruangNama = String(cathlab.kamarpasien_ruang_nama ?? "").trim();
    const masukTanggal = (
      String(cathlab.kamarpasien_masuk_tanggal ?? "").trim() ||
      String(cathlab.kamarpasien_masuk ?? "").trim().slice(0, 10)
    ).slice(0, 10);
    const statusKamar = String(cathlab.kamarpasien_status ?? "").trim();

    if (!kamarPasienId) {
      return {
        status: "zero_or_empty",
        totalRp: null,
        itemCount: 0,
        kamarPasienId: "",
        ruangNama,
        masukTanggal,
        statusKamar,
      };
    }

    const items = await this.listDetailFarmasi(pendaftaranId, kamarPasienId);
    const totalRp = computeFarmasiTotalFloor(items);
    if (!Number.isFinite(totalRp) || totalRp <= 0) {
      return {
        status: "zero_or_empty",
        totalRp: null,
        itemCount: items.length,
        kamarPasienId,
        ruangNama,
        masukTanggal,
        statusKamar,
      };
    }

    return {
      status: "ok",
      totalRp,
      itemCount: items.length,
      kamarPasienId,
      ruangNama,
      masukTanggal,
      statusKamar,
    };
  }

  async resolveFieldsForTindakan(
    noRm: string,
    tindakanTanggal?: string,
    opts?: {
      wantKrs?: boolean;
      wantConsumable?: boolean;
      onlyDischargedForKrs?: boolean;
    },
  ): Promise<ResolvedRealCostFields | null> {
    const wantKrs = opts?.wantKrs !== false;
    const wantConsumable = opts?.wantConsumable !== false;
    const onlyDischargedForKrs = opts?.onlyDischargedForKrs !== false;

    const rows = await this.listRegistrationsByNoRm(noRm);
    const chosen = pickRealCostRegistration(rows, tindakanTanggal);
    if (!chosen) return null;

    const pendaftaranId = String(chosen.pendaftaran_id ?? "").trim();
    if (!pendaftaranId) return null;

    const pendaftaranNo = String(chosen.pendaftaran_no ?? "").trim();
    const tanggalMrs = String(chosen.pendaftaran_mrs ?? "").trim().slice(0, 10);
    const tanggalKrsRaw = String(chosen.pendaftaran_krs ?? "").trim().slice(0, 10);
    const tanggalKrs = parseIsoDayMs(tanggalKrsRaw) !== null ? tanggalKrsRaw : "";
    const isDischarged = Boolean(tanggalKrs);
    const statusBilling = String(chosen.status_billing ?? "").trim();
    const kondisiKeluar = String(chosen.kondisi_nama ?? "").trim();

    const krsPromise: Promise<ResolvedRealCostFields["krs"]> = !wantKrs
      ? Promise.resolve({
          status: "skipped",
          totalRp: null,
          totalRaw: "",
          ruangSummary: "",
        })
      : onlyDischargedForKrs && !isDischarged
        ? Promise.resolve({
            status: "belum_krs",
            totalRp: null,
            totalRaw: "",
            ruangSummary: "",
          })
        : this.getTarifTotal(pendaftaranId).then((tarif) => {
            if (tarif.totalRp === null || tarif.totalRp <= 0) {
              return {
                status: "zero_or_empty" as const,
                totalRp: null,
                totalRaw: "",
                ruangSummary: "",
              };
            }
            const ruangSummary = tarif.ruangDetails
              .map((d) => (d.kelas ? `${d.ruang} (${d.kelas})` : d.ruang))
              .join(", ");
            return {
              status: "ok" as const,
              totalRp: tarif.totalRp,
              totalRaw:
                tarif.totalRaw || `Rp.${tarif.totalRp.toLocaleString("id-ID")}`,
              ruangSummary,
            };
          });

    const consumablePromise: Promise<ResolvedRealCostFields["consumable"]> =
      !wantConsumable
        ? Promise.resolve({
            status: "skipped",
            totalRp: null,
            itemCount: 0,
            kamarPasienId: "",
            ruangNama: "",
            masukTanggal: "",
          })
        : this.getCathlabFarmasi(pendaftaranId, tindakanTanggal).then((c) => ({
            status: c.status,
            totalRp: c.totalRp,
            itemCount: c.itemCount,
            kamarPasienId: c.kamarPasienId,
            ruangNama: c.ruangNama,
            masukTanggal: c.masukTanggal,
          }));

    const [krs, consumable] = await Promise.all([krsPromise, consumablePromise]);

    return {
      pendaftaranId,
      pendaftaranNo,
      tanggalMrs,
      tanggalKrs,
      isDischarged,
      statusBilling,
      kondisiKeluar,
      krs,
      consumable,
    };
  }

  async resolveForTindakan(
    noRm: string,
    tindakanTanggal?: string,
    opts?: { onlyDischarged?: boolean },
  ): Promise<ResolvedRealCost | null> {
    const onlyDischarged = opts?.onlyDischarged !== false;
    const rows = await this.listRegistrationsByNoRm(noRm);
    const chosen = pickRealCostRegistration(rows, tindakanTanggal);
    if (!chosen) return null;

    const pendaftaranId = String(chosen.pendaftaran_id ?? "").trim();
    if (!pendaftaranId) return null;

    const pendaftaranNo = String(chosen.pendaftaran_no ?? "").trim();
    const tanggalMrs = String(chosen.pendaftaran_mrs ?? "").trim().slice(0, 10);
    const tanggalKrsRaw = String(chosen.pendaftaran_krs ?? "").trim().slice(0, 10);
    const tanggalKrs = parseIsoDayMs(tanggalKrsRaw) !== null ? tanggalKrsRaw : "";
    const isDischarged = Boolean(tanggalKrs);
    const statusBilling = String(chosen.status_billing ?? "").trim();
    const kondisiKeluar = String(chosen.kondisi_nama ?? "").trim();

    if (onlyDischarged && !isDischarged) {
      return {
        status: "belum_krs",
        pendaftaranId,
        pendaftaranNo,
        tanggalMrs,
        statusBilling,
      };
    }

    const tarif = await this.getTarifTotal(pendaftaranId);
    if (tarif.totalRp === null || tarif.totalRp <= 0) {
      return {
        status: "zero_or_empty",
        pendaftaranId,
        pendaftaranNo,
        tanggalMrs,
        tanggalKrs,
      };
    }

    const ruangSummary = tarif.ruangDetails
      .map((d) => (d.kelas ? `${d.ruang} (${d.kelas})` : d.ruang))
      .join(", ");

    return {
      status: "ok",
      totalRp: tarif.totalRp,
      totalRaw: tarif.totalRaw || `Rp.${tarif.totalRp.toLocaleString("id-ID")}`,
      pendaftaranId,
      pendaftaranNo,
      tanggalMrs,
      tanggalKrs,
      statusBilling,
      kondisiKeluar,
      ruangSummary,
      isDischarged,
    };
  }

  async close(): Promise<void> {
    if (this.browser) {
      await this.browser.close().catch(() => undefined);
      this.browser = null;
      this.context = null;
    }
  }
}
