import fs from "node:fs";
import path from "node:path";
import { config, ensureDirs } from "../config.js";

const LOCK_PATH = () => path.join(config.checkpointDir, "bot.lock");

export type LockInfo = {
  locked: boolean;
  owner?: string;
  pid?: number;
  at?: number;
  ageMs?: number;
};

export function getLockInfo(): LockInfo {
  const p = LOCK_PATH();
  if (!fs.existsSync(p)) return { locked: false };
  try {
    const j = JSON.parse(fs.readFileSync(p, "utf8")) as {
      owner?: string;
      pid?: number;
      at?: number;
    };
    const ageMs = Date.now() - (j.at ?? 0);
    if (ageMs >= 30 * 60_000) return { locked: false };
    return {
      locked: true,
      owner: j.owner,
      pid: j.pid,
      at: j.at,
      ageMs,
    };
  } catch {
    return { locked: true };
  }
}

export function acquireLock(owner: string): () => void {
  ensureDirs();
  const p = LOCK_PATH();
  if (fs.existsSync(p)) {
    const raw = fs.readFileSync(p, "utf8");
    let age = 0;
    try {
      const j = JSON.parse(raw) as { at?: number };
      age = Date.now() - (j.at ?? 0);
    } catch {
      age = 0;
    }
    if (age < 30 * 60_000) {
      throw new Error(
        `Bot lain masih berjalan (lock: ${p}). Hapus file jika stale.`,
      );
    }
  }
  fs.writeFileSync(
    p,
    JSON.stringify({ owner, at: Date.now(), pid: process.pid }, null, 2),
  );
  return () => {
    try {
      fs.unlinkSync(p);
    } catch {
      /* ignore */
    }
  };
}
