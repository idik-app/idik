import { getPasien, mapSimrsToIdikPayload } from "../simrs/getPasien.js";
import {
  SimrsWebPasienClient,
  normalizeTanggalLahir,
} from "../simrs/searchPasienWeb.js";
import { ensureIdikSession } from "../idik/login.js";
import {
  listPasien,
  listTindakan,
  patchPasien,
} from "../idik/pasien-api.js";
import { isEmptyValue } from "../idik/empty-fields.js";
import { acquireLock } from "../util/lock.js";
import { postBotStatus } from "../idik/bot-status.js";
import {
  writeLiveProgress,
  type LiveLogEntry,
} from "../util/liveProgress.js";

export type PasienMissingKey = "tgl_lahir" | "alamat" | "no_telp";

export type BotWorkflowId =
  | "pasien-empty"
  | "tindakan-sep-kelas"
  | "tindakan-realcost-krs"
  | "tindakan-history-accession";

export type PembiayaanBreakdown = {
  bpjsPbi: number;
  npbi: number;
  umum: number;
  asuransi: number;
};

export type KrsBreakdown = {
  totalRpSum: number;
  belumKrs: number;
  zeroOrEmpty: number;
  countWithValue: number;
  consumableRpSum?: number;
  consumableCount?: number;
  noCathlabRoom?: number;
};

export type AccessionBreakdown = {
  withPacsLink: number;
  withoutPacsLink: number;
  noCathlabRoom: number;
  noTindakanRow: number;
  pacsIndexTotal?: number;
  pacsPhotoFound?: number;
  pacsPhotoMissing?: number;
  pacsFallbackResolved?: number;
};

export type FillEmptyStats = {
  workflow?: BotWorkflowId;
  masterTotal: number;
  incompleteTotal: number;
  unlinkedTindakanRms: number;
  missingBreakdown: { tgl_lahir: number; alamat: number; no_telp: number };
  targetTotal: number;
  checked: number;
  simrsFound: number;
  simrsNotFound: number;
  readyToPatch: number;
  patched: number;
  failed: number;
  noNewData: number;
  filledFields: { tanggalLahir: number; alamat: number; noHP: number };
  pembiayaanBreakdown?: PembiayaanBreakdown;
  krsBreakdown?: KrsBreakdown;
  accessionBreakdown?: AccessionBreakdown;
};

export type FillEmptyRowStatus =
  | "patched"
  | "preview"
  | "no_new_data"
  | "not_found"
  | "failed";

export type FillEmptyRowEvent = {
  at: string;
  id: string;
  noRm: string;
  nama: string;
  missing: string[];
  status: FillEmptyRowStatus;
  patchPreview: Record<string, string>;
  error?: string;
};

export type FillEmptyEvent =
  | { type: "log"; at: string; level: "info" | "warn" | "error"; message: string }
  | { type: "stats"; at: string; stats: FillEmptyStats }
  | { type: "row"; row: FillEmptyRowEvent }
  | { type: "finished"; at: string; aborted: boolean; dryRun: boolean; stats: FillEmptyStats };

export type FillEmptyOptions = {
  dryRun?: boolean;
  /** 0 = tanpa batas (proses semua pasien yang belum lengkap). */
  limit?: number;
  /** Mulai dari indeks ke-N (opsional untuk uji sampel / batch). */
  offset?: number;
  /** Jumlah lookup SIMRS paralel per gelombang (default 5). */
  concurrency?: number;
  /** Khusus Real Cost KRS: hanya isi pasien yang sudah punya tanggal KRS di SIMRS (default true). */
  onlyDischarged?: boolean;
  /** Khusus Real Cost: isi kolom krs (Total KRS) yang kosong (default true). */
  includeKrs?: boolean;
  /** Khusus Real Cost: isi kolom consumable (Total Biaya Farmasi CATHLAB) yang kosong (default true). */
  includeConsumable?: boolean;
  source?: "cli" | "ui";
  signal?: AbortSignal;
  onEvent?: (ev: FillEmptyEvent) => void;
};

function getPasienMissingDemografi(row: Record<string, unknown>): PasienMissingKey[] {
  const missing: PasienMissingKey[] = [];
  const dob = row.tgl_lahir ?? row.tanggal_lahir ?? row.tanggalLahir;
  const alamat = row.alamat;
  const telp = row.no_telp ?? row.no_hp ?? row.noHP;

  if (isEmptyValue(dob)) missing.push("tgl_lahir");
  if (isEmptyValue(alamat)) missing.push("alamat");
  if (isEmptyValue(telp)) missing.push("no_telp");
  return missing;
}

function maskPhone(p: string): string {
  if (p.length <= 6) return "***";
  return `${p.slice(0, 4)}****${p.slice(-3)}`;
}

export async function runFillEmpty(opts: FillEmptyOptions = {}): Promise<FillEmptyStats> {
  const dryRun = opts.dryRun !== false;
  const limit =
    typeof opts.limit === "number" && Number.isFinite(opts.limit) ? opts.limit : 0;
  const offset =
    typeof opts.offset === "number" && Number.isFinite(opts.offset) && opts.offset > 0
      ? Math.trunc(opts.offset)
      : 0;
  const concurrency = Math.min(Math.max(Math.trunc(opts.concurrency ?? 5), 1), 10);
  const signal = opts.signal;
  const source: "cli" | "ui" = opts.source ?? "cli";
  const startedAt = new Date().toISOString();
  const recentRows: FillEmptyRowEvent[] = [];
  const recentLogs: LiveLogEntry[] = [];
  let lastSnapshotWrite = 0;

  const stats: FillEmptyStats = {
    workflow: "pasien-empty",
    masterTotal: 0,
    incompleteTotal: 0,
    unlinkedTindakanRms: 0,
    missingBreakdown: { tgl_lahir: 0, alamat: 0, no_telp: 0 },
    targetTotal: 0,
    checked: 0,
    simrsFound: 0,
    simrsNotFound: 0,
    readyToPatch: 0,
    patched: 0,
    failed: 0,
    noNewData: 0,
    filledFields: { tanggalLahir: 0, alamat: 0, noHP: 0 },
  };

  const persistSnapshot = (
    status: "running" | "done" | "aborted" | "error",
    force = false,
    errorMsg: string | null = null,
  ) => {
    const now = Date.now();
    if (!force && now - lastSnapshotWrite < 1000) return;
    lastSnapshotWrite = now;
    const nowIso = new Date(now).toISOString();
    writeLiveProgress({
      source,
      pid: process.pid,
      status,
      mode: dryRun ? "dry-run" : "write",
      startedAt,
      updatedAt: nowIso,
      finishedAt: status === "running" ? null : nowIso,
      stats: {
        ...stats,
        missingBreakdown: { ...stats.missingBreakdown },
        filledFields: { ...stats.filledFields },
      },
      rows: recentRows.slice(0, 200),
      logs: recentLogs.slice(-250),
      error: errorMsg,
    });
  };

  const emit = (ev: FillEmptyEvent) => {
    if (ev.type === "row") {
      recentRows.unshift(ev.row);
      if (recentRows.length > 200) recentRows.length = 200;
      persistSnapshot("running");
    } else if (ev.type === "log") {
      recentLogs.push({ at: ev.at, level: ev.level, message: ev.message });
      if (recentLogs.length > 250) recentLogs.shift();
      persistSnapshot("running");
    } else if (ev.type === "stats") {
      persistSnapshot("running", true);
    } else if (ev.type === "finished") {
      persistSnapshot(ev.aborted ? "aborted" : "done", true);
    }
    try {
      opts.onEvent?.(ev);
    } catch {
      /* ignore listener errors */
    }
  };
  const log = (level: "info" | "warn" | "error", message: string) => {
    if (level === "warn") console.warn(message);
    else if (level === "error") console.error(message);
    else console.log(message);
    emit({ type: "log", at: new Date().toISOString(), level, message });
  };

  const release = acquireLock("fill-empty");
  const simrsClient = new SimrsWebPasienClient();
  persistSnapshot("running", true);

  let aborted = false;

  try {
    log("info", `[fill-empty] Login sesi IDIK (${dryRun ? "DRY-RUN" : "WRITE"})...`);
    const session = await ensureIdikSession();
    await postBotStatus(session, { state: "running" });

    log("info", "[fill-empty] Memuat daftar master pasien & tindakan dari IDIK...");
    const [pasienRows, tindakanRows] = await Promise.all([
      listPasien(session, 5000),
      listTindakan(session, "", 10000),
    ]);

    const incompletePasien = pasienRows.filter((r) => {
      const noRm = String(r.no_rm ?? r.noRM ?? "").trim();
      if (!noRm) return false;
      return getPasienMissingDemografi(r).length > 0;
    });

    const masterRmSet = new Set(
      pasienRows
        .map((r) => String(r.no_rm ?? r.noRM ?? "").replace(/\D/g, ""))
        .filter(Boolean),
    );
    const unlinkedTindakanRms = new Set<string>();
    for (const t of tindakanRows) {
      const rmDigits = String(t.no_rm ?? t.rm ?? "").replace(/\D/g, "");
      if (rmDigits.length >= 3 && !masterRmSet.has(rmDigits)) {
        unlinkedTindakanRms.add(rmDigits);
      }
    }

    for (const r of incompletePasien) {
      for (const k of getPasienMissingDemografi(r)) {
        stats.missingBreakdown[k]++;
      }
    }

    const sliced = offset > 0 ? incompletePasien.slice(offset) : incompletePasien;
    const targets = limit > 0 ? sliced.slice(0, limit) : sliced;

    stats.masterTotal = pasienRows.length;
    stats.incompleteTotal = incompletePasien.length;
    stats.unlinkedTindakanRms = unlinkedTindakanRms.size;
    stats.targetTotal = targets.length;
    emit({ type: "stats", at: new Date().toISOString(), stats: { ...stats } });

    log(
      "info",
      `[fill-empty] Master pasien=${stats.masterTotal}, belum lengkap=${stats.incompleteTotal} ` +
        `(tgl_lahir=${stats.missingBreakdown.tgl_lahir}, alamat=${stats.missingBreakdown.alamat}, no_telp=${stats.missingBreakdown.no_telp}), ` +
        `diproses=${targets.length}, RM tindakan tanpa master=${stats.unlinkedTindakanRms}`,
    );

    if (targets.length === 0) {
      log("info", "[fill-empty] Semua field tgl_lahir, alamat, no_telp master pasien sudah terisi.");
      await postBotStatus(session, { state: "ok", ms: 0 });
      emit({ type: "finished", at: new Date().toISOString(), aborted: false, dryRun, stats: { ...stats } });
      return stats;
    }

    log("info", "[fill-empty] Membuka sesi SIMRS (menu Master Pasien)...");
    await simrsClient.init();
    log("info", "[fill-empty] Sesi SIMRS siap. Mulai sinkronisasi...");

    const previewSamples: Array<{
      id: string;
      no_rm: string;
      missing: PasienMissingKey[];
      patchPreview: Record<string, string>;
    }> = [];

    const processOne = async (row: Record<string, unknown>) => {
      if (signal?.aborted) return;
      const id = String(row.id ?? "").trim();
      const noRm = String(row.no_rm ?? row.noRM ?? "").trim();
      const nama = String(row.nama ?? row.nama_pasien ?? "").trim();
      if (!id || !noRm) return;

      stats.checked++;
      const missing = getPasienMissingDemografi(row);

      let simrs = await simrsClient.findByNoRm(noRm).catch(() => null);

      if (
        !simrs ||
        (!simrs.tanggalLahir && missing.includes("tgl_lahir")) ||
        (!simrs.alamat && missing.includes("alamat"))
      ) {
        const gp = await getPasien(noRm).catch(() => ({
          ok: false as const,
          error: "fetch error",
          ms: 0,
        }));
        if (gp.ok) {
          const mapped = mapSimrsToIdikPayload(gp.data);
          const fallbackDob = normalizeTanggalLahir(mapped.tanggalLahir);
          const fallbackAlamat = isEmptyValue(mapped.alamat)
            ? ""
            : mapped.alamat.trim();
          if (!simrs) {
            simrs = {
              noRM: mapped.noRM,
              nama: mapped.nama,
              jenisKelamin: mapped.jenisKelamin,
              tanggalLahir: fallbackDob,
              alamat: fallbackAlamat,
              noHP: "",
            };
          } else {
            if (!simrs.tanggalLahir && fallbackDob)
              simrs.tanggalLahir = fallbackDob;
            if (!simrs.alamat && fallbackAlamat) simrs.alamat = fallbackAlamat;
          }
        }
      }

      if (!simrs) {
        stats.simrsNotFound++;
        emit({
          type: "row",
          row: {
            at: new Date().toISOString(),
            id,
            noRm,
            nama,
            missing,
            status: "not_found",
            patchPreview: {},
          },
        });
        return;
      }
      stats.simrsFound++;

      const patch: Record<string, string> = {};
      if (missing.includes("tgl_lahir") && simrs.tanggalLahir) {
        patch.tanggalLahir = simrs.tanggalLahir;
      }
      if (missing.includes("alamat") && simrs.alamat) {
        patch.alamat = simrs.alamat;
      }
      if (missing.includes("no_telp") && simrs.noHP) {
        patch.noHP = simrs.noHP;
      }

      if (Object.keys(patch).length === 0) {
        stats.noNewData++;
        emit({
          type: "row",
          row: {
            at: new Date().toISOString(),
            id,
            noRm,
            nama: nama || simrs.nama,
            missing,
            status: "no_new_data",
            patchPreview: {},
          },
        });
        return;
      }

      stats.readyToPatch++;
      if (patch.tanggalLahir) stats.filledFields.tanggalLahir++;
      if (patch.alamat) stats.filledFields.alamat++;
      if (patch.noHP) stats.filledFields.noHP++;

      const patchPreview: Record<string, string> = {
        ...(patch.tanggalLahir ? { tanggalLahir: patch.tanggalLahir } : {}),
        ...(patch.alamat
          ? {
              alamat: `${patch.alamat.slice(0, 42)}${patch.alamat.length > 42 ? "…" : ""}`,
            }
          : {}),
        ...(patch.noHP ? { noHP: maskPhone(patch.noHP) } : {}),
      };

      if (previewSamples.length < 10) {
        previewSamples.push({
          id,
          no_rm: noRm,
          missing,
          patchPreview,
        });
      }

      if (dryRun) {
        emit({
          type: "row",
          row: {
            at: new Date().toISOString(),
            id,
            noRm,
            nama: nama || simrs.nama,
            missing,
            status: "preview",
            patchPreview,
          },
        });
        return;
      }

      const res = await patchPasien(session, id, patch);
      if (res.ok) {
        stats.patched++;
        emit({
          type: "row",
          row: {
            at: new Date().toISOString(),
            id,
            noRm,
            nama: nama || simrs.nama,
            missing,
            status: "patched",
            patchPreview,
          },
        });
      } else {
        stats.failed++;
        log("warn", `  [FAIL] RM ${noRm} (${id}): ${res.error}`);
        emit({
          type: "row",
          row: {
            at: new Date().toISOString(),
            id,
            noRm,
            nama: nama || simrs.nama,
            missing,
            status: "failed",
            patchPreview,
            error: res.error,
          },
        });
      }
    };

    for (let i = 0; i < targets.length; i += concurrency) {
      if (signal?.aborted) {
        aborted = true;
        log("warn", `[fill-empty] Dihentikan oleh pengguna pada ${stats.checked}/${targets.length}.`);
        break;
      }
      const batch = targets.slice(i, i + concurrency);
      await Promise.all(
        batch.map((row) =>
          processOne(row).catch((err) => {
            stats.failed++;
            const msg = err instanceof Error ? err.message : String(err);
            log("warn", `  [ERR] RM ${String(row.no_rm ?? "")}: ${msg}`);
            emit({
              type: "row",
              row: {
                at: new Date().toISOString(),
                id: String(row.id ?? ""),
                noRm: String(row.no_rm ?? row.noRM ?? ""),
                nama: String(row.nama ?? ""),
                missing: getPasienMissingDemografi(row),
                status: "failed",
                patchPreview: {},
                error: msg,
              },
            });
          }),
        ),
      );
      emit({ type: "stats", at: new Date().toISOString(), stats: { ...stats } });
      const done = Math.min(i + batch.length, targets.length);
      if (done % 50 < concurrency || done === targets.length) {
        log(
          "info",
          `  progress ${done}/${targets.length} | found=${stats.simrsFound} ready=${stats.readyToPatch}` +
            (dryRun ? "" : ` patched=${stats.patched} fail=${stats.failed}`),
        );
      }
    }

    log(
      "info",
      aborted
        ? `[fill-empty] Selesai lebih awal (dihentikan): checked=${stats.checked}, patched=${stats.patched}, fail=${stats.failed}`
        : `[fill-empty] Selesai: checked=${stats.checked}, found=${stats.simrsFound}, ready=${stats.readyToPatch}, patched=${stats.patched}, fail=${stats.failed}`,
    );

    if (previewSamples.length > 0) {
      console.log("\n=== CONTOH PATCH (maks 10, kontak disamarkan) ===");
      for (const s of previewSamples) {
        console.log(
          `  RM ${s.no_rm} | kosong: [${s.missing.join(", ")}] -> isi:`,
          s.patchPreview,
        );
      }
    }
    if (dryRun) {
      console.log(
        "\n[dry-run] Belum ada data yang diubah. Jalankan dengan --write untuk menyimpan ke IDIK.",
      );
    }

    await postBotStatus(session, { state: "ok", ms: 0 });
    emit({
      type: "finished",
      at: new Date().toISOString(),
      aborted,
      dryRun,
      stats: { ...stats },
    });
    return stats;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    persistSnapshot("error", true, msg);
    throw err;
  } finally {
    await simrsClient.close();
    release();
  }
}
