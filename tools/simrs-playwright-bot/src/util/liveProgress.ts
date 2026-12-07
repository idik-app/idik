import fs from "node:fs";
import path from "node:path";
import { config, ensureDirs } from "../config.js";
import type { LockInfo } from "./lock.js";
import type {
  BotWorkflowId,
  FillEmptyRowEvent,
  FillEmptyStats,
} from "../workflows/fill-empty.js";

export type LiveLogEntry = {
  at: string;
  level: "info" | "warn" | "error";
  message: string;
};

export type LiveProgressSnapshot = {
  source: "cli" | "ui";
  pid: number;
  workflow?: BotWorkflowId;
  status: "running" | "done" | "aborted" | "error";
  mode: "dry-run" | "write";
  startedAt: string;
  updatedAt: string;
  finishedAt: string | null;
  stats: FillEmptyStats;
  rows: FillEmptyRowEvent[];
  logs: LiveLogEntry[];
  error?: string | null;
};

const LIVE_PROGRESS_PATH = () =>
  path.join(config.checkpointDir, "live-progress.json");

export function writeLiveProgress(snapshot: LiveProgressSnapshot): void {
  try {
    ensureDirs();
    const target = LIVE_PROGRESS_PATH();
    const tmp = `${target}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(snapshot), "utf8");
    fs.renameSync(tmp, target);
  } catch {
    /* ignore write race */
  }
}

export function readLiveProgress(): LiveProgressSnapshot | null {
  const target = LIVE_PROGRESS_PATH();
  if (!fs.existsSync(target)) return null;
  try {
    const parsed = JSON.parse(
      fs.readFileSync(target, "utf8"),
    ) as LiveProgressSnapshot;
    if (!parsed || typeof parsed !== "object" || !parsed.stats) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function parseCliLogProgress(
  logPath: string,
  lockInfo: LockInfo,
): LiveProgressSnapshot | null {
  if (!logPath || !fs.existsSync(logPath)) return null;
  try {
    const stat = fs.statSync(logPath);
    const raw = fs.readFileSync(logPath, "utf8");
    const lines = raw
      .split(/\r?\n/)
      .map((l) => l.trimEnd())
      .filter((l) => l.trim().length > 0);
    if (lines.length === 0) return null;

    const mode: "dry-run" | "write" = raw.includes("--write")
      ? "write"
      : "dry-run";

    const stats: FillEmptyStats = {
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

    let finished = false;
    let aborted = false;
    let errorMsg: string | null = null;

    for (const line of lines) {
      const mHeader = line.match(
        /Master pasien=(\d+),\s*(?:incomplete|belum lengkap)=(\d+)\s*\(tgl_lahir=(\d+),\s*alamat=(\d+),\s*no_telp=(\d+)\),\s*diproses=(\d+),\s*RM tindakan tanpa master=(\d+)/,
      );
      if (mHeader) {
        stats.masterTotal = Number(mHeader[1]);
        stats.incompleteTotal = Number(mHeader[2]);
        stats.missingBreakdown = {
          tgl_lahir: Number(mHeader[3]),
          alamat: Number(mHeader[4]),
          no_telp: Number(mHeader[5]),
        };
        stats.targetTotal = Number(mHeader[6]);
        stats.unlinkedTindakanRms = Number(mHeader[7]);
        continue;
      }

      const mProg = line.match(
        /progress\s+(\d+)\/(\d+)\s*\|\s*found=(\d+)\s+ready=(\d+)(?:\s+patched=(\d+)\s+fail=(\d+))?/,
      );
      if (mProg) {
        stats.checked = Number(mProg[1]);
        stats.targetTotal = Number(mProg[2]);
        stats.simrsFound = Number(mProg[3]);
        stats.readyToPatch = Number(mProg[4]);
        if (mProg[5] !== undefined) stats.patched = Number(mProg[5]);
        if (mProg[6] !== undefined) stats.failed = Number(mProg[6]);
        stats.simrsNotFound = Math.max(0, stats.checked - stats.simrsFound);
        stats.noNewData = Math.max(0, stats.simrsFound - stats.readyToPatch);
        continue;
      }

      const mDone = line.match(
        /\[fill-empty\]\s+Selesai(?: lebih awal \(dihentikan\))?:\s*checked=(\d+)(?:,\s*found=(\d+))?(?:,\s*ready=(\d+))?,\s*patched=(\d+),\s*fail=(\d+)/,
      );
      if (mDone) {
        finished = true;
        aborted = line.includes("dihentikan");
        stats.checked = Number(mDone[1]);
        if (mDone[2] !== undefined) stats.simrsFound = Number(mDone[2]);
        if (mDone[3] !== undefined) stats.readyToPatch = Number(mDone[3]);
        stats.patched = Number(mDone[4]);
        stats.failed = Number(mDone[5]);
        stats.simrsNotFound = Math.max(0, stats.checked - stats.simrsFound);
        stats.noNewData = Math.max(0, stats.simrsFound - stats.readyToPatch);
        continue;
      }

      if (line.includes("[fill-empty] Error:")) {
        errorMsg = line;
      }
    }

    const startedMs = lockInfo.at ?? stat.birthtimeMs ?? stat.mtimeMs;
    const updatedIso = stat.mtime.toISOString();
    const status: LiveProgressSnapshot["status"] = errorMsg
      ? "error"
      : finished
        ? aborted
          ? "aborted"
          : "done"
        : lockInfo.locked
          ? "running"
          : "done";

    const logs: LiveLogEntry[] = lines.slice(-250).map((msg) => ({
      at: updatedIso,
      level:
        msg.includes("[FAIL]") || msg.includes("[ERR]") || msg.includes("Error:")
          ? "warn"
          : "info",
      message: msg,
    }));

    return {
      source: "cli",
      pid: lockInfo.pid ?? 0,
      status,
      mode,
      startedAt: new Date(startedMs).toISOString(),
      updatedAt: updatedIso,
      finishedAt: status === "running" ? null : updatedIso,
      stats,
      rows: [],
      logs,
      error: errorMsg,
    };
  } catch {
    return null;
  }
}
