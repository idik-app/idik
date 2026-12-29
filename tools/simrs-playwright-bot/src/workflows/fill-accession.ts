import { ensureIdikSession } from "../idik/login.js";
import { listTindakan, patchTindakan } from "../idik/pasien-api.js";
import { isEmptyValue } from "../idik/empty-fields.js";
import { postBotStatus } from "../idik/bot-status.js";
import { SimrsWebHistoryTindakanClient } from "../simrs/searchHistoryTindakanWeb.js";
import {
  isPacsConfigured,
  loadSynapseXaIndex,
  type PacsXaIndex,
  type PacsXaStudy,
} from "../pacs/synapseClient.js";
import { acquireLock } from "../util/lock.js";
import { writeLiveProgress, type LiveLogEntry } from "../util/liveProgress.js";
import type {
  FillEmptyOptions,
  FillEmptyRowEvent,
  FillEmptyStats,
} from "./fill-empty.js";

export async function runFillAccession(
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
    workflow: "tindakan-history-accession",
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
    accessionBreakdown: {
      withPacsLink: 0,
      withoutPacsLink: 0,
      noCathlabRoom: 0,
      noTindakanRow: 0,
      pacsIndexTotal: 0,
      pacsPhotoFound: 0,
      pacsPhotoMissing: 0,
      pacsFallbackResolved: 0,
    },
  };

  const cloneStats = (): FillEmptyStats => ({
    ...stats,
    missingBreakdown: { ...stats.missingBreakdown },
    filledFields: { ...stats.filledFields },
    accessionBreakdown: stats.accessionBreakdown
      ? { ...stats.accessionBreakdown }
      : undefined,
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
      workflow: "tindakan-history-accession",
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

  const release = acquireLock("fill-accession");
  const historyClient = new SimrsWebHistoryTindakanClient();
  let aborted = false;
  let session: Awaited<ReturnType<typeof ensureIdikSession>> | null = null;

  try {
    emitLog(
      "info",
      `[fill-accession] Memulai (${dryRun ? "DRY-RUN" : "WRITE"}, offset=${offset}, limit=${limit || "semua"}, konkurensi=${concurrency})`,
    );
    emitLog("info", "[fill-accession] Login ke IDIK dan memuat daftar tindakan...");
    session = await ensureIdikSession();
    await postBotStatus(session, {
      state: "running",
      step: "fill-accession-history",
    });
    const tindakanList = await listTindakan(session, "", 10000);
    stats.masterTotal = tindakanList.length;

    const incomplete: Array<{
      id: string;
      noRm: string;
      nama: string;
      tanggal: string;
      tindakan: string;
      dokter: string;
    }> = [];

    for (const row of tindakanList) {
      const id = String(row.id ?? "").trim();
      const noRm = String(row.no_rm ?? "").trim();
      if (!id || !noRm) continue;
      if (!isEmptyValue(row.accession_no)) continue;
      const nama = String(row.nama_pasien ?? row.nama ?? "").trim();
      const tanggal = String(row.tanggal ?? row.tanggal_tindakan ?? "")
        .trim()
        .slice(0, 10);
      const tindakan = String(row.tindakan ?? "").trim();
      const dokter = String(row.dokter ?? "").trim();
      incomplete.push({ id, noRm, nama, tanggal, tindakan, dokter });
    }

    stats.incompleteTotal = incomplete.length;
    const sliced = incomplete.slice(offset);
    const target = limit > 0 ? sliced.slice(0, limit) : sliced;
    stats.targetTotal = target.length;
    stats.unlinkedTindakanRms = new Set(target.map((x) => x.noRm)).size;

    emitLog(
      "info",
      `[fill-accession] Total tindakan=${stats.masterTotal}, accession_no kosong=${stats.incompleteTotal}, diproses=${stats.targetTotal} (${stats.unlinkedTindakanRms} No. RM unik)`,
    );
    emitStats(true);

    if (target.length === 0) {
      emitLog("info", "[fill-accession] Semua tindakan sudah memiliki accession_no.");
      await postBotStatus(session, { state: "ok", step: "fill-accession-done" });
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

    emitLog("info", "[fill-accession] Login ke SIMRS Web (menu History Pasien)...");
    await historyClient.init();
    emitLog("info", "[fill-accession] Sesi SIMRS siap.");

    let pacsIndex: PacsXaIndex | null = null;
    if (isPacsConfigured()) {
      try {
        emitLog("info", "[fill-accession] Memuat indeks study XA dari Synapse PACS...");
        pacsIndex = await loadSynapseXaIndex();
        if (stats.accessionBreakdown) {
          stats.accessionBreakdown.pacsIndexTotal = pacsIndex.totalXa;
        }
        emitLog(
          "info",
          `[fill-accession] Indeks PACS siap: ${pacsIndex.loadedCount}/${pacsIndex.totalXa} study XA dimuat (${pacsIndex.byAccession.size} memiliki Accession No).`,
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        emitLog(
          "warn",
          `[fill-accession] PACS dilewati (${msg}). Melanjutkan pakai SIMRS History Pasien saja.`,
        );
      }
    } else {
      emitLog(
        "info",
        "[fill-accession] PACS_SYNAPSE_USER/PASS belum diisi di .env — verifikasi foto PACS dilewati.",
      );
    }

    emitLog("info", "[fill-accession] Mulai mengambil ID Tindakan ruang CATHLAB...");

    const samplePreviews: Array<{
      noRm: string;
      tanggal: string;
      accessionNo: string;
      tindakanNama: string;
      dokterNama: string;
      hasPacsLink: boolean;
      pacsStatus: string;
      fromPacsFallback: boolean;
    }> = [];

    const saveOrPreviewAccession = async (
      item: (typeof target)[number],
      namaDisplay: string,
      accessionNo: string,
      previewObj: Record<string, string>,
      sampleMeta: {
        tindakanNama: string;
        dokterNama: string;
        hasPacsLink: boolean;
        pacsStatus: string;
        fromPacsFallback: boolean;
      },
    ) => {
      if (samplePreviews.length < 10) {
        samplePreviews.push({
          noRm: item.noRm,
          tanggal: item.tanggal,
          accessionNo,
          ...sampleMeta,
        });
      }

      if (dryRun) {
        emitRow({
          at: new Date().toISOString(),
          id: item.id,
          noRm: item.noRm,
          nama: namaDisplay,
          missing: ["accession_no"],
          status: "preview",
          patchPreview: previewObj,
        });
        return;
      }

      const res = await patchTindakan(session!, item.id, {
        accession_no: accessionNo,
      });
      if (res.ok) {
        stats.patched++;
        emitRow({
          at: new Date().toISOString(),
          id: item.id,
          noRm: item.noRm,
          nama: namaDisplay,
          missing: ["accession_no"],
          status: "patched",
          patchPreview: previewObj,
        });
      } else {
        stats.failed++;
        emitRow({
          at: new Date().toISOString(),
          id: item.id,
          noRm: item.noRm,
          nama: namaDisplay,
          missing: ["accession_no"],
          status: "failed",
          patchPreview: previewObj,
          error: res.error,
        });
      }
    };

    const tryPacsFallback = async (
      item: (typeof target)[number],
      namaDisplay: string,
    ): Promise<{ handled: boolean; pacsNote?: string }> => {
      if (!pacsIndex) return { handled: false };
      const pacsStudy: PacsXaStudy | null = pacsIndex.findByMrnAndDate(
        item.noRm,
        item.tanggal,
        3,
      );
      if (!pacsStudy) return { handled: false };

      if (pacsStudy.accessionNumber) {
        stats.simrsFound++;
        stats.readyToPatch++;
        if (stats.accessionBreakdown) {
          stats.accessionBreakdown.withPacsLink++;
          stats.accessionBreakdown.pacsPhotoFound =
            (stats.accessionBreakdown.pacsPhotoFound ?? 0) + 1;
          stats.accessionBreakdown.pacsFallbackResolved =
            (stats.accessionBreakdown.pacsFallbackResolved ?? 0) + 1;
        }
        const pacsStatus = `Foto Ada (${pacsStudy.imageCount} gbr · Fallback PACS)`;
        const previewObj: Record<string, string> = {
          accession_no: pacsStudy.accessionNumber,
          pacs: pacsStatus,
        };
        if (pacsStudy.procedureDescription) {
          previewObj.tindakan_pacs = pacsStudy.procedureDescription;
        }
        await saveOrPreviewAccession(
          item,
          namaDisplay,
          pacsStudy.accessionNumber,
          previewObj,
          {
            tindakanNama: pacsStudy.procedureDescription,
            dokterNama: "",
            hasPacsLink: true,
            pacsStatus,
            fromPacsFallback: true,
          },
        );
        return { handled: true };
      }

      return {
        handled: false,
        pacsNote: `Foto PACS ada (${pacsStudy.imageCount} gbr, ${pacsStudy.studyDate}) tetapi Accession No kosong di PACS`,
      };
    };

    const processOne = async (item: (typeof target)[number]) => {
      const namaDisplay = item.tanggal
        ? `${item.nama || "—"} (${item.tanggal})`
        : item.nama;
      try {
        const resolved = await historyClient.resolveAccessionForTindakan(
          item.noRm,
          item.tanggal,
          {
            idikTindakan: item.tindakan,
            idikDokter: item.dokter,
          },
        );
        stats.checked++;

        if (resolved.status === "no_pasien") {
          const fb = await tryPacsFallback(item, namaDisplay);
          if (fb.handled) return;
          stats.simrsNotFound++;
          emitRow({
            at: new Date().toISOString(),
            id: item.id,
            noRm: item.noRm,
            nama: namaDisplay,
            missing: ["accession_no"],
            status: "not_found",
            patchPreview: fb.pacsNote ? { catatan: fb.pacsNote } : {},
          });
          return;
        }

        if (resolved.status === "no_cathlab") {
          const fb = await tryPacsFallback(item, namaDisplay);
          if (fb.handled) return;
          stats.noNewData++;
          if (stats.accessionBreakdown) stats.accessionBreakdown.noCathlabRoom++;
          emitRow({
            at: new Date().toISOString(),
            id: item.id,
            noRm: item.noRm,
            nama: namaDisplay,
            missing: ["accession_no"],
            status: "no_new_data",
            patchPreview: {
              catatan: fb.pacsNote
                ? `Tanpa CATHLAB di SIMRS · ${fb.pacsNote}`
                : "Tidak ada ruang CATHLAB di History RI (±7 hari)",
            },
          });
          return;
        }

        if (resolved.status === "no_tindakan") {
          const fb = await tryPacsFallback(item, namaDisplay);
          if (fb.handled) return;
          stats.simrsFound++;
          stats.noNewData++;
          if (stats.accessionBreakdown) stats.accessionBreakdown.noTindakanRow++;
          emitRow({
            at: new Date().toISOString(),
            id: item.id,
            noRm: item.noRm,
            nama: namaDisplay,
            missing: ["accession_no"],
            status: "no_new_data",
            patchPreview: {
              catatan: fb.pacsNote
                ? `Tab Tindakan SIMRS kosong · ${fb.pacsNote}`
                : `Tab Tindakan kosong (${resolved.pendaftaranNo || resolved.pendaftaranId})`,
            },
          });
          return;
        }

        stats.simrsFound++;
        stats.readyToPatch++;

        let pacsStatus = "";
        let hasVerifiedPacs = resolved.hasPacsLink;
        if (pacsIndex) {
          const byAcc = pacsIndex.findByAccession(resolved.accessionNo);
          const byMrn = !byAcc
            ? pacsIndex.findByMrnAndDate(item.noRm, item.tanggal, 3)
            : null;
          const matchedPacs = byAcc ?? byMrn;
          if (matchedPacs && matchedPacs.imageCount > 0) {
            hasVerifiedPacs = true;
            if (stats.accessionBreakdown) {
              stats.accessionBreakdown.pacsPhotoFound =
                (stats.accessionBreakdown.pacsPhotoFound ?? 0) + 1;
            }
            pacsStatus = byAcc
              ? `Foto Ada (${matchedPacs.imageCount} gbr)`
              : `Foto Ada (${matchedPacs.imageCount} gbr · match RM)`;
          } else {
            if (stats.accessionBreakdown) {
              stats.accessionBreakdown.pacsPhotoMissing =
                (stats.accessionBreakdown.pacsPhotoMissing ?? 0) + 1;
            }
            pacsStatus = "Belum ada foto di PACS";
          }
        }

        if (stats.accessionBreakdown) {
          if (hasVerifiedPacs) stats.accessionBreakdown.withPacsLink++;
          else stats.accessionBreakdown.withoutPacsLink++;
        }

        const previewObj: Record<string, string> = {
          accession_no: resolved.accessionNo,
        };
        if (pacsStatus) {
          previewObj.pacs = pacsStatus;
        }
        if (resolved.tindakanNama) {
          previewObj.tindakan_simrs = resolved.tindakanNama;
        }
        if (resolved.dokterNama) {
          previewObj.dokter_simrs = resolved.dokterNama;
        }
        if (resolved.masukTanggal) {
          previewObj.cathlab = `${resolved.masukTanggal}${hasVerifiedPacs ? " · PACS" : ""}`;
        }

        await saveOrPreviewAccession(
          item,
          namaDisplay,
          resolved.accessionNo,
          previewObj,
          {
            tindakanNama: resolved.tindakanNama,
            dokterNama: resolved.dokterNama,
            hasPacsLink: hasVerifiedPacs,
            pacsStatus,
            fromPacsFallback: false,
          },
        );
      } catch (err) {
        stats.checked++;
        stats.failed++;
        const msg = err instanceof Error ? err.message : String(err);
        emitRow({
          at: new Date().toISOString(),
          id: item.id,
          noRm: item.noRm,
          nama: namaDisplay,
          missing: ["accession_no"],
          status: "failed",
          patchPreview: {},
          error: msg,
        });
      }
    };

    for (let i = 0; i < target.length; i += concurrency) {
      if (signal?.aborted) {
        aborted = true;
        emitLog("warn", `[fill-accession] Dihentikan oleh pengguna di indeks ${i}/${target.length}.`);
        break;
      }
      const batch = target.slice(i, i + concurrency);
      await Promise.all(batch.map((item) => processOne(item)));
      emitStats();

      const done = Math.min(i + concurrency, target.length);
      if (done % 50 === 0 || done === target.length) {
        const ab = stats.accessionBreakdown!;
        const pacsPart =
          (ab.pacsIndexTotal ?? 0) > 0
            ? ` | fotoPACS=${ab.pacsPhotoFound ?? 0}, belumPACS=${ab.pacsPhotoMissing ?? 0}, fallbackPACS=${ab.pacsFallbackResolved ?? 0}`
            : "";
        emitLog(
          "info",
          `[fill-accession] Progres ${done}/${target.length} | cathlabFound=${stats.simrsFound} | ready=${stats.readyToPatch}${pacsPart} | patched=${stats.patched} | noCathlab=${ab.noCathlabRoom} | fail=${stats.failed}`,
        );
      }
    }

    if (dryRun && samplePreviews.length > 0) {
      emitLog("info", "[fill-accession] Contoh preview 10 baris pertama:");
      for (const s of samplePreviews) {
        const tag = s.pacsStatus
          ? ` [${s.pacsStatus}]`
          : s.hasPacsLink
            ? " [PACS]"
            : "";
        emitLog(
          "info",
          `  RM ${s.noRm} (${s.tanggal || "-"}) => accession_no=${s.accessionNo} | ${s.tindakanNama || "-"}${tag}`,
        );
      }
    }

    const ab = stats.accessionBreakdown!;
    const pacsSummary =
      (ab.pacsIndexTotal ?? 0) > 0
        ? `, fotoPACS=${ab.pacsPhotoFound ?? 0}, belumPACS=${ab.pacsPhotoMissing ?? 0}, fallbackPACS=${ab.pacsFallbackResolved ?? 0}`
        : `, PACS=${ab.withPacsLink}, nonPACS=${ab.withoutPacsLink}`;
    emitLog(
      "info",
      `[fill-accession] ${aborted ? "DIHENTIKAN" : "SELESAI"} (${dryRun ? "DRY-RUN" : "WRITE"}): checked=${stats.checked}/${stats.targetTotal}, found=${stats.simrsFound}, ready=${stats.readyToPatch}${pacsSummary}, patched=${stats.patched}, noCathlab=${ab.noCathlabRoom}, noTindakan=${ab.noTindakanRow}, fail=${stats.failed}`,
    );

    if (session) {
      await postBotStatus(session, {
        state: aborted ? "idle" : stats.failed > 0 && stats.patched === 0 ? "error" : "ok",
        step: aborted ? "fill-accession-aborted" : "fill-accession-done",
      }).catch(() => undefined);
    }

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
    emitLog("error", `[fill-accession] Error fatal: ${msg}`);
    if (session) {
      await postBotStatus(session, {
        state: "error",
        step: "fill-accession-error",
        error: msg,
      }).catch(() => undefined);
    }
    persistSnapshot("error", true, msg);
    throw err;
  } finally {
    await historyClient.close();
    release();
  }
}
