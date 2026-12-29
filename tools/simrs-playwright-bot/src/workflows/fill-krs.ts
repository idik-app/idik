import { ensureIdikSession } from "../idik/login.js";
import { listTindakan, patchTindakan } from "../idik/pasien-api.js";
import { isEmptyValue } from "../idik/empty-fields.js";
import { postBotStatus } from "../idik/bot-status.js";
import { SimrsWebRealCostClient } from "../simrs/searchRealCostWeb.js";
import { acquireLock } from "../util/lock.js";
import { writeLiveProgress, type LiveLogEntry } from "../util/liveProgress.js";
import type {
  FillEmptyOptions,
  FillEmptyRowEvent,
  FillEmptyStats,
} from "./fill-empty.js";

function formatRp(n: number): string {
  return `Rp ${Math.round(n).toLocaleString("id-ID")}`;
}

export async function runFillKrs(
  opts: FillEmptyOptions = {},
): Promise<FillEmptyStats> {
  const dryRun = opts.dryRun !== false;
  const onlyDischarged = opts.onlyDischarged !== false;
  const includeKrs = opts.includeKrs !== false;
  const includeConsumable = opts.includeConsumable !== false;
  if (!includeKrs && !includeConsumable) {
    throw new Error("Minimal satu kolom target harus aktif: Total KRS (krs) atau Consumable (consumable).");
  }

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
    workflow: "tindakan-realcost-krs",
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
    krsBreakdown: {
      totalRpSum: 0,
      belumKrs: 0,
      zeroOrEmpty: 0,
      countWithValue: 0,
      consumableRpSum: 0,
      consumableCount: 0,
      noCathlabRoom: 0,
    },
  };

  const cloneStats = (): FillEmptyStats => ({
    ...stats,
    missingBreakdown: { ...stats.missingBreakdown },
    filledFields: { ...stats.filledFields },
    krsBreakdown: stats.krsBreakdown ? { ...stats.krsBreakdown } : undefined,
  });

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
      workflow: "tindakan-realcost-krs",
      status,
      mode: dryRun ? "dry-run" : "write",
      startedAt,
      updatedAt: nowIso,
      finishedAt: status === "running" ? null : nowIso,
      stats: cloneStats(),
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
      stats: cloneStats(),
    });
    persistSnapshot("running", forcePersist);
  };

  const emitRow = (row: FillEmptyRowEvent) => {
    recentRows.unshift(row);
    if (recentRows.length > 250) recentRows.length = 250;
    opts.onEvent?.({ type: "row", row });
  };

  const targetFieldLabel =
    includeKrs && includeConsumable
      ? "krs + consumable"
      : includeKrs
        ? "krs"
        : "consumable";

  const release = acquireLock("fill-krs");
  const realCostClient = new SimrsWebRealCostClient();
  let aborted = false;
  let session: Awaited<ReturnType<typeof ensureIdikSession>> | null = null;

  try {
    emitLog(
      "info",
      `[fill-realcost] Memulai (${dryRun ? "DRY-RUN" : "WRITE"}, target=${targetFieldLabel}, filterKRS=${onlyDischarged ? "sudah KRS" : "termasuk masih rawat"}, offset=${offset}, limit=${limit || "semua"}, konkurensi=${concurrency})`,
    );
    emitLog("info", "[fill-realcost] Login ke IDIK dan memuat daftar tindakan...");
    session = await ensureIdikSession();
    await postBotStatus(session, {
      state: "running",
      step: "fill-krs-realcost",
    });
    const tindakanList = await listTindakan(session, "", 10000);

    stats.masterTotal = tindakanList.length;

    const incomplete: Array<{
      id: string;
      noRm: string;
      nama: string;
      tanggal: string;
      needKrs: boolean;
      needConsumable: boolean;
      missing: string[];
    }> = [];

    let emptyKrsCount = 0;
    let emptyConsCount = 0;

    for (const row of tindakanList) {
      const id = String(row.id ?? "").trim();
      const noRm = String(row.no_rm ?? "").trim();
      if (!id || !noRm) continue;
      const needKrs = includeKrs && isEmptyValue(row.krs);
      const needConsumable = includeConsumable && isEmptyValue(row.consumable);
      if (needKrs) emptyKrsCount++;
      if (needConsumable) emptyConsCount++;
      if (!needKrs && !needConsumable) continue;
      const missing: string[] = [];
      if (needKrs) missing.push("krs");
      if (needConsumable) missing.push("consumable");
      const nama = String(row.nama_pasien ?? row.nama ?? "").trim();
      const tanggal = String(row.tanggal ?? row.tanggal_tindakan ?? "")
        .trim()
        .slice(0, 10);
      incomplete.push({ id, noRm, nama, tanggal, needKrs, needConsumable, missing });
    }

    stats.incompleteTotal = incomplete.length;
    const sliced = incomplete.slice(offset);
    const target = limit > 0 ? sliced.slice(0, limit) : sliced;
    stats.targetTotal = target.length;
    stats.unlinkedTindakanRms = new Set(target.map((x) => x.noRm)).size;

    emitLog(
      "info",
      `[fill-realcost] Total tindakan=${stats.masterTotal}, kosong (krs=${emptyKrsCount}, consumable=${emptyConsCount}, baris target=${stats.incompleteTotal}), diproses=${stats.targetTotal} (${stats.unlinkedTindakanRms} No. RM unik)`,
    );
    emitStats(true);

    if (target.length === 0) {
      emitLog("info", `[fill-realcost] Semua tindakan sudah terisi untuk target (${targetFieldLabel}).`);
      await postBotStatus(session, { state: "ok", step: "fill-krs-done" });
      persistSnapshot("done", true);
      opts.onEvent?.({
        type: "finished",
        at: new Date().toISOString(),
        aborted: false,
        dryRun,
        stats: cloneStats(),
      });
      return stats;
    }

    emitLog("info", "[fill-realcost] Login ke SIMRS Web (menu Real Cost / Fitur Data Kasir)...");
    await realCostClient.init();
    emitLog("info", "[fill-realcost] Sesi SIMRS siap. Mulai mengambil data Real Cost & Farmasi CATHLAB...");

    const samplePreviews: Array<{
      noRm: string;
      tanggal: string;
      pendaftaranNo: string;
      mrsKrs: string;
      krsRp?: number;
      consumableRp?: number;
      farmasiItems?: number;
    }> = [];

    const processOne = async (item: (typeof target)[number]) => {
      const namaDisplay = item.tanggal
        ? `${item.nama || "—"} (${item.tanggal})`
        : item.nama;
      try {
        const resolved = await realCostClient.resolveFieldsForTindakan(
          item.noRm,
          item.tanggal,
          {
            wantKrs: item.needKrs,
            wantConsumable: item.needConsumable,
            onlyDischargedForKrs: onlyDischarged,
          },
        );
        stats.checked++;

        if (!resolved) {
          stats.simrsNotFound++;
          emitRow({
            at: new Date().toISOString(),
            id: item.id,
            noRm: item.noRm,
            nama: namaDisplay,
            missing: item.missing,
            status: "not_found",
            patchPreview: {},
          });
          return;
        }

        stats.simrsFound++;

        const patchPayload: Record<string, number> = {};
        const previewObj: Record<string, string> = {};
        const notes: string[] = [];

        if (item.needKrs) {
          if (resolved.krs.status === "ok" && resolved.krs.totalRp) {
            patchPayload.krs = resolved.krs.totalRp;
            previewObj.krs = formatRp(resolved.krs.totalRp);
          } else if (resolved.krs.status === "belum_krs") {
            if (stats.krsBreakdown) stats.krsBreakdown.belumKrs++;
            notes.push("krs: belum KRS (masih dirawat)");
          } else if (resolved.krs.status === "zero_or_empty") {
            notes.push("krs: Rp 0");
          }
        }

        if (item.needConsumable) {
          if (resolved.consumable.status === "ok" && resolved.consumable.totalRp) {
            patchPayload.consumable = resolved.consumable.totalRp;
            previewObj.consumable = `${formatRp(resolved.consumable.totalRp)} (${resolved.consumable.itemCount} item)`;
          } else if (resolved.consumable.status === "no_cathlab_room") {
            if (stats.krsBreakdown) {
              stats.krsBreakdown.noCathlabRoom =
                (stats.krsBreakdown.noCathlabRoom ?? 0) + 1;
            }
            notes.push("consumable: tidak ada ruang CATHLAB");
          } else if (resolved.consumable.status === "zero_or_empty") {
            notes.push("consumable: farmasi CATHLAB Rp 0");
          }
        }

        const mrsKrs = resolved.tanggalKrs
          ? `${resolved.tanggalMrs || "-"} → ${resolved.tanggalKrs}`
          : `${resolved.tanggalMrs || "-"} → Belum KRS`;

        if (Object.keys(patchPayload).length === 0) {
          stats.noNewData++;
          if (
            stats.krsBreakdown &&
            resolved.krs.status !== "belum_krs" &&
            resolved.consumable.status !== "no_cathlab_room"
          ) {
            stats.krsBreakdown.zeroOrEmpty++;
          }
          emitRow({
            at: new Date().toISOString(),
            id: item.id,
            noRm: item.noRm,
            nama: namaDisplay,
            missing: item.missing,
            status: "no_new_data",
            patchPreview: {
              info: notes.join("; ") || "Belum tersedia di Real Cost",
              ...(resolved.pendaftaranNo ? { no_daftar: resolved.pendaftaranNo } : {}),
              rawat: mrsKrs,
            },
          });
          return;
        }

        stats.readyToPatch++;
        if (stats.krsBreakdown) {
          if (patchPayload.krs) {
            stats.krsBreakdown.totalRpSum += patchPayload.krs;
            stats.krsBreakdown.countWithValue++;
          }
          if (patchPayload.consumable) {
            stats.krsBreakdown.consumableRpSum =
              (stats.krsBreakdown.consumableRpSum ?? 0) + patchPayload.consumable;
            stats.krsBreakdown.consumableCount =
              (stats.krsBreakdown.consumableCount ?? 0) + 1;
          }
        }

        if (resolved.pendaftaranNo) previewObj.no_daftar = resolved.pendaftaranNo;
        previewObj.rawat = mrsKrs;
        if (patchPayload.consumable && resolved.consumable.masukTanggal) {
          previewObj.cathlab = resolved.consumable.masukTanggal;
        }
        if (notes.length > 0) {
          previewObj.catatan = notes.join("; ");
        }

        if (samplePreviews.length < 10) {
          samplePreviews.push({
            noRm: item.noRm,
            tanggal: item.tanggal,
            pendaftaranNo: resolved.pendaftaranNo,
            mrsKrs,
            krsRp: patchPayload.krs,
            consumableRp: patchPayload.consumable,
            farmasiItems: resolved.consumable.itemCount || undefined,
          });
        }

        if (dryRun) {
          emitRow({
            at: new Date().toISOString(),
            id: item.id,
            noRm: item.noRm,
            nama: namaDisplay,
            missing: item.missing,
            status: "preview",
            patchPreview: previewObj,
          });
          return;
        }

        const res = await patchTindakan(session!, item.id, patchPayload);
        if (res.ok) {
          stats.patched++;
          emitRow({
            at: new Date().toISOString(),
            id: item.id,
            noRm: item.noRm,
            nama: namaDisplay,
            missing: item.missing,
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
            nama: namaDisplay,
            missing: item.missing,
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
          nama: namaDisplay,
          missing: item.missing,
          status: "failed",
          patchPreview: {},
          error: msg,
        });
      }
    };

    for (let i = 0; i < target.length; i += concurrency) {
      if (signal?.aborted) {
        aborted = true;
        emitLog("warn", "[fill-realcost] Dihentikan oleh pengguna.");
        break;
      }
      const batch = target.slice(i, i + concurrency);
      await Promise.all(batch.map((item) => processOne(item)));
      emitStats();
      if (stats.checked % 50 < concurrency || stats.checked === target.length) {
        emitLog(
          "info",
          `  progress ${stats.checked}/${target.length} | realCost=${stats.simrsFound} ready=${stats.readyToPatch}${
            dryRun ? "" : ` patched=${stats.patched} fail=${stats.failed}`
          }`,
        );
      }
    }

    const kb = stats.krsBreakdown ?? {
      totalRpSum: 0,
      belumKrs: 0,
      zeroOrEmpty: 0,
      countWithValue: 0,
      consumableRpSum: 0,
      consumableCount: 0,
      noCathlabRoom: 0,
    };
    emitLog(
      "info",
      `[fill-realcost] Selesai${aborted ? " lebih awal (dihentikan)" : ""}: checked=${stats.checked}, realCostFound=${stats.simrsFound}, ready=${stats.readyToPatch}, patched=${stats.patched}, fail=${stats.failed} | KRS=${kb.countWithValue} (${formatRp(kb.totalRpSum)}), Consumable=${kb.consumableCount ?? 0} (${formatRp(kb.consumableRpSum ?? 0)}), belumKRS=${kb.belumKrs}, noCathlab=${kb.noCathlabRoom ?? 0}`,
    );

    if (samplePreviews.length > 0 && !opts.onEvent) {
      console.log("\n=== CONTOH PEMETAAN REAL COST -> KRS & CONSUMABLE ===");
      for (const s of samplePreviews) {
        const parts: string[] = [];
        if (s.krsRp) parts.push(`krs=${formatRp(s.krsRp)}`);
        if (s.consumableRp) {
          parts.push(`consumable=${formatRp(s.consumableRp)} (${s.farmasiItems ?? 0} item)`);
        }
        console.log(
          `  RM ${s.noRm} (${s.tanggal || "-"}) | ${s.pendaftaranNo} [${s.mrsKrs}] -> ${parts.join(" | ")}`,
        );
      }
    }

    await postBotStatus(session, {
      state: "ok",
      step: aborted ? "fill-krs-aborted" : "fill-krs-done",
    });
    persistSnapshot(aborted ? "aborted" : "done", true);
    opts.onEvent?.({
      type: "finished",
      at: new Date().toISOString(),
      aborted,
      dryRun,
      stats: cloneStats(),
    });
    return stats;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    emitLog("error", `[fill-realcost] Error: ${msg}`);
    persistSnapshot("error", true, msg);
    await postBotStatus(session, { state: "error", error: msg });
    throw err;
  } finally {
    await realCostClient.close();
    release();
  }
}
