import { ensureIdikSession } from "../idik/login.js";
import { listTindakan, patchTindakan } from "../idik/pasien-api.js";
import { isEmptyValue } from "../idik/empty-fields.js";
import { postBotStatus } from "../idik/bot-status.js";
import { SimrsWebSepClient } from "../simrs/searchSepWeb.js";
import { acquireLock } from "../util/lock.js";
import { writeLiveProgress, type LiveLogEntry } from "../util/liveProgress.js";
import type {
  FillEmptyEvent,
  FillEmptyOptions,
  FillEmptyRowEvent,
  FillEmptyStats,
  PembiayaanBreakdown,
} from "./fill-empty.js";

function bumpPembiayaanBreakdown(
  breakdown: PembiayaanBreakdown,
  jenis: "BPJS" | "NPBI" | "Umum" | "Asuransi",
) {
  if (jenis === "BPJS") breakdown.bpjsPbi++;
  else if (jenis === "NPBI") breakdown.npbi++;
  else if (jenis === "Umum") breakdown.umum++;
  else if (jenis === "Asuransi") breakdown.asuransi++;
}

export async function runFillKelasPembiayaan(
  opts: FillEmptyOptions = {},
): Promise<FillEmptyStats> {
  const dryRun = opts.dryRun !== false;
  const limit =
    typeof opts.limit === "number" && Number.isFinite(opts.limit) ? opts.limit : 0;
  const offset =
    typeof opts.offset === "number" && Number.isFinite(opts.offset) && opts.offset > 0
      ? Math.trunc(opts.offset)
      : 0;
  const concurrency = Math.min(Math.max(Math.trunc(opts.concurrency ?? 6), 1), 10);
  const signal = opts.signal;
  const source: "cli" | "ui" = opts.source ?? "cli";
  const startedAt = new Date().toISOString();
  const recentRows: FillEmptyRowEvent[] = [];
  const recentLogs: LiveLogEntry[] = [];
  let lastSnapshotWrite = 0;

  const stats: FillEmptyStats = {
    workflow: "tindakan-sep-kelas",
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
    pembiayaanBreakdown: { bpjsPbi: 0, npbi: 0, umum: 0, asuransi: 0 },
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
      workflow: "tindakan-sep-kelas",
      status,
      mode: dryRun ? "dry-run" : "write",
      startedAt,
      updatedAt: nowIso,
      finishedAt: status === "running" ? null : nowIso,
      stats: {
        ...stats,
        missingBreakdown: { ...stats.missingBreakdown },
        filledFields: { ...stats.filledFields },
        pembiayaanBreakdown: stats.pembiayaanBreakdown
          ? { ...stats.pembiayaanBreakdown }
          : undefined,
      },
      rows: recentRows.slice(0, 250),
      logs: recentLogs.slice(-250),
      error: errorMsg,
    });
  };

  const emitLog = (level: "info" | "warn" | "error", message: string) => {
    const at = new Date().toISOString();
    recentLogs.push({ at, level, message });
    if (recentLogs.length > 300) recentLogs.shift();
    if (level === "error") console.error(message);
    else if (level === "warn") console.warn(message);
    else console.log(message);
    opts.onEvent?.({ type: "log", at, level, message });
  };

  const emitStats = (forcePersist = false) => {
    opts.onEvent?.({
      type: "stats",
      at: new Date().toISOString(),
      stats: {
        ...stats,
        missingBreakdown: { ...stats.missingBreakdown },
        filledFields: { ...stats.filledFields },
        pembiayaanBreakdown: stats.pembiayaanBreakdown
          ? { ...stats.pembiayaanBreakdown }
          : undefined,
      },
    });
    persistSnapshot("running", forcePersist);
  };

  const emitRow = (row: FillEmptyRowEvent) => {
    recentRows.unshift(row);
    if (recentRows.length > 250) recentRows.length = 250;
    opts.onEvent?.({ type: "row", row });
  };

  const release = acquireLock("fill-kelas-pembiayaan");
  const sepClient = new SimrsWebSepClient();
  let aborted = false;
  let session: Awaited<ReturnType<typeof ensureIdikSession>> | null = null;

  try {
    emitLog(
      "info",
      `[fill-kelas] Memulai (${dryRun ? "DRY-RUN" : "WRITE"}, offset=${offset}, limit=${limit || "semua"}, konkurensi=${concurrency})`,
    );
    emitLog("info", "[fill-kelas] Login ke IDIK dan memuat daftar tindakan...");
    session = await ensureIdikSession();
    await postBotStatus(session, {
      state: "running",
      step: "fill-kelas-pembiayaan",
    });
    const tindakanList = await listTindakan(session, "", 10000);

    stats.masterTotal = tindakanList.length;

    const incomplete: Array<{
      id: string;
      noRm: string;
      nama: string;
      tanggal: string;
    }> = [];

    for (const row of tindakanList) {
      const id = String(row.id ?? "").trim();
      const noRm = String(row.no_rm ?? "").trim();
      if (!id || !noRm) continue;
      if (!isEmptyValue(row.kelas_pembiayaan)) continue;
      const nama = String(row.nama_pasien ?? row.nama ?? "").trim();
      const tanggal = String(row.tanggal ?? row.tanggal_tindakan ?? "")
        .trim()
        .slice(0, 10);
      incomplete.push({ id, noRm, nama, tanggal });
    }

    stats.incompleteTotal = incomplete.length;
    const sliced = incomplete.slice(offset);
    const target = limit > 0 ? sliced.slice(0, limit) : sliced;
    stats.targetTotal = target.length;
    stats.unlinkedTindakanRms = new Set(target.map((x) => x.noRm)).size;

    emitLog(
      "info",
      `[fill-kelas] Total tindakan=${stats.masterTotal}, kelas_pembiayaan kosong=${stats.incompleteTotal}, diproses=${stats.targetTotal} (${stats.unlinkedTindakanRms} No. RM unik)`,
    );
    emitStats(true);

    if (target.length === 0) {
      emitLog("info", "[fill-kelas] Semua tindakan sudah memiliki kelas_pembiayaan.");
      await postBotStatus(session, { state: "ok", step: "fill-kelas-done" });
      persistSnapshot("done", true);
      opts.onEvent?.({
        type: "finished",
        at: new Date().toISOString(),
        aborted: false,
        dryRun,
        stats,
      });
      return stats;
    }

    emitLog("info", "[fill-kelas] Login ke SIMRS Web (menu Cetak SEP / SEP_2)...");
    await sepClient.init();
    emitLog("info", "[fill-kelas] Sesi SIMRS siap. Mulai mengambil Jenis & Kelas dari Cetak SEP...");

    const samplePreviews: Array<{
      noRm: string;
      tanggal: string;
      kelasPembiayaan: string;
      rawJenis: string;
      rawKelas: string;
    }> = [];

    const processOne = async (item: (typeof target)[number]) => {
      try {
        const rows = await sepClient.listSepByNoRm(item.noRm);
        stats.checked++;

        if (rows.length === 0) {
          stats.simrsNotFound++;
          emitRow({
            at: new Date().toISOString(),
            id: item.id,
            noRm: item.noRm,
            nama: item.tanggal ? `${item.nama || "—"} (${item.tanggal})` : item.nama,
            missing: ["kelas_pembiayaan"],
            status: "not_found",
            patchPreview: {},
          });
          return;
        }

        stats.simrsFound++;
        const resolved = await sepClient.resolveForTindakan(item.noRm, item.tanggal);
        if (!resolved) {
          stats.noNewData++;
          emitRow({
            at: new Date().toISOString(),
            id: item.id,
            noRm: item.noRm,
            nama: item.tanggal ? `${item.nama || "—"} (${item.tanggal})` : item.nama,
            missing: ["kelas_pembiayaan"],
            status: "no_new_data",
            patchPreview: {},
          });
          return;
        }

        stats.readyToPatch++;
        if (stats.pembiayaanBreakdown) {
          bumpPembiayaanBreakdown(stats.pembiayaanBreakdown, resolved.jenis);
        }

        const previewObj: Record<string, string> = {
          kelas_pembiayaan: resolved.kelasPembiayaan,
          jenis_sep: resolved.rawJenis,
          ...(resolved.rawKelas ? { kelas_sep: resolved.rawKelas } : {}),
          ...(resolved.sepTgl
            ? {
                sep: `${resolved.sepTgl}${resolved.sepLayanan ? ` (${resolved.sepLayanan})` : ""}`,
              }
            : {}),
        };

        if (samplePreviews.length < 10) {
          samplePreviews.push({
            noRm: item.noRm,
            tanggal: item.tanggal,
            kelasPembiayaan: resolved.kelasPembiayaan,
            rawJenis: resolved.rawJenis,
            rawKelas: resolved.rawKelas,
          });
        }

        if (dryRun) {
          emitRow({
            at: new Date().toISOString(),
            id: item.id,
            noRm: item.noRm,
            nama: item.tanggal ? `${item.nama || "—"} (${item.tanggal})` : item.nama,
            missing: ["kelas_pembiayaan"],
            status: "preview",
            patchPreview: previewObj,
          });
          return;
        }

        const res = await patchTindakan(session!, item.id, {
          kelas_pembiayaan: resolved.kelasPembiayaan,
        });
        if (res.ok) {
          stats.patched++;
          emitRow({
            at: new Date().toISOString(),
            id: item.id,
            noRm: item.noRm,
            nama: item.tanggal ? `${item.nama || "—"} (${item.tanggal})` : item.nama,
            missing: ["kelas_pembiayaan"],
            status: "patched",
            patchPreview: previewObj,
          });
        } else {
          stats.failed++;
          emitLog("warn", `  [FAIL] RM ${item.noRm} (${item.id}): ${res.error}`);
          emitRow({
            at: new Date().toISOString(),
            id: item.id,
            noRm: item.noRm,
            nama: item.tanggal ? `${item.nama || "—"} (${item.tanggal})` : item.nama,
            missing: ["kelas_pembiayaan"],
            status: "failed",
            patchPreview: previewObj,
            error: res.error,
          });
        }
      } catch (err) {
        stats.failed++;
        const msg = err instanceof Error ? err.message : String(err);
        emitLog("warn", `  [ERR] RM ${item.noRm}: ${msg}`);
        emitRow({
          at: new Date().toISOString(),
          id: item.id,
          noRm: item.noRm,
          nama: item.tanggal ? `${item.nama || "—"} (${item.tanggal})` : item.nama,
          missing: ["kelas_pembiayaan"],
          status: "failed",
          patchPreview: {},
          error: msg,
        });
      }
    };

    for (let i = 0; i < target.length; i += concurrency) {
      if (signal?.aborted) {
        aborted = true;
        emitLog("warn", "[fill-kelas] Dihentikan oleh pengguna.");
        break;
      }
      const batch = target.slice(i, i + concurrency);
      await Promise.all(batch.map((item) => processOne(item)));
      emitStats();
      if (stats.checked % 50 < concurrency || stats.checked === target.length) {
        emitLog(
          "info",
          `  progress ${stats.checked}/${target.length} | sep=${stats.simrsFound} ready=${stats.readyToPatch}${
            dryRun ? "" : ` patched=${stats.patched} fail=${stats.failed}`
          }`,
        );
      }
    }

    const pb = stats.pembiayaanBreakdown ?? {
      bpjsPbi: 0,
      npbi: 0,
      umum: 0,
      asuransi: 0,
    };
    emitLog(
      "info",
      `[fill-kelas] Selesai${aborted ? " lebih awal (dihentikan)" : ""}: checked=${stats.checked}, sepFound=${stats.simrsFound}, ready=${stats.readyToPatch}, patched=${stats.patched}, fail=${stats.failed} (BPJS-PBI=${pb.bpjsPbi}, NPBI=${pb.npbi}, Umum=${pb.umum}, Asuransi=${pb.asuransi})`,
    );

    if (samplePreviews.length > 0 && !opts.onEvent) {
      console.log("\n=== CONTOH PEMETAAN CETAK SEP -> KELAS PEMBIAYAAN ===");
      for (const s of samplePreviews) {
        console.log(
          `  RM ${s.noRm} (${s.tanggal || "-"}) | SEP Jenis="${s.rawJenis}" Kelas="${s.rawKelas || "-"}" -> ${s.kelasPembiayaan}`,
        );
      }
    }

    await postBotStatus(session, {
      state: "ok",
      step: aborted ? "fill-kelas-aborted" : "fill-kelas-done",
    });
    persistSnapshot(aborted ? "aborted" : "done", true);
    opts.onEvent?.({
      type: "finished",
      at: new Date().toISOString(),
      aborted,
      dryRun,
      stats,
    });
    return stats;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    emitLog("error", `[fill-kelas] Error: ${msg}`);
    persistSnapshot("error", true, msg);
    await postBotStatus(session, { state: "error", error: msg });
    throw err;
  } finally {
    await sepClient.close();
    release();
  }
}
