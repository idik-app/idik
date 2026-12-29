import http from "node:http";
import { exec } from "node:child_process";
import { config } from "../config.js";
import { runPreflight, type PreflightResult } from "../util/preflight.js";
import { getLockInfo, type LockInfo } from "../util/lock.js";
import {
  parseCliLogProgress,
  readLiveProgress,
  type LiveProgressSnapshot,
} from "../util/liveProgress.js";
import {
  runFillEmpty,
  type BotWorkflowId,
  type FillEmptyEvent,
  type FillEmptyRowEvent,
  type FillEmptyStats,
} from "../workflows/fill-empty.js";
import { runFillKelasPembiayaan } from "../workflows/fill-kelas-pembiayaan.js";
import { runFillKrs } from "../workflows/fill-krs.js";
import { runFillAccession } from "../workflows/fill-accession.js";
import { renderBotDashboardHtml } from "./dashboardHtml.js";

type UiRunStatus = "idle" | "running" | "done" | "aborted" | "error";

type LogEntry = {
  at: string;
  level: "info" | "warn" | "error";
  message: string;
};

type UiState = {
  workflow: BotWorkflowId;
  queue: BotWorkflowId[];
  queueIndex: number;
  status: UiRunStatus;
  mode: "dry-run" | "write";
  startedAt: string | null;
  finishedAt: string | null;
  error: string | null;
  stats: FillEmptyStats | null;
  preflight: PreflightResult | null;
  rows: FillEmptyRowEvent[];
  logs: LogEntry[];
};

const VALID_WORKFLOWS: BotWorkflowId[] = [
  "pasien-empty",
  "tindakan-sep-kelas",
  "tindakan-realcost-krs",
  "tindakan-history-accession",
];

function isValidWorkflow(v: unknown): v is BotWorkflowId {
  return typeof v === "string" && (VALID_WORKFLOWS as string[]).includes(v);
}

const WORKFLOW_LABELS: Record<BotWorkflowId, string> = {
  "pasien-empty": "Master Pasien (Demografi Kosong)",
  "tindakan-sep-kelas": "Kelas Pembiayaan Tindakan (SEP)",
  "tindakan-realcost-krs": "Total KRS & Consumable",
  "tindakan-history-accession": "Accession No (History + PACS)",
};

const MAX_ROWS = 500;
const MAX_LOGS = 400;

function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8").trim();
        resolve(raw ? (JSON.parse(raw) as Record<string, unknown>) : {});
      } catch {
        resolve({});
      }
    });
    req.on("error", () => resolve({}));
  });
}

function sendJson(res: http.ServerResponse, code: number, body: unknown) {
  res.writeHead(code, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(body));
}

function openBrowserUrl(url: string) {
  if (process.platform === "win32") {
    exec(`start "" "${url}"`);
  } else if (process.platform === "darwin") {
    exec(`open "${url}"`);
  } else {
    exec(`xdg-open "${url}"`);
  }
}

async function isExistingBotUiServer(port: number): Promise<boolean> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/state`, {
      signal: AbortSignal.timeout(1500),
    });
    if (!res.ok) return false;
    const data = (await res.json()) as Record<string, unknown>;
    const urls = data.urls as Record<string, unknown> | undefined;
    return (
      typeof data.status === "string" &&
      Boolean(urls && typeof urls.simrsWebUrl === "string" && typeof urls.idikBaseUrl === "string")
    );
  } catch {
    return false;
  }
}

function tryListen(server: http.Server, port: number): Promise<"ok" | "in_use"> {
  return new Promise((resolve, reject) => {
    const onError = (err: NodeJS.ErrnoException) => {
      server.removeListener("listening", onListening);
      if (err.code === "EADDRINUSE") {
        resolve("in_use");
      } else {
        reject(err);
      }
    };
    const onListening = () => {
      server.removeListener("error", onError);
      resolve("ok");
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(port, "127.0.0.1");
  });
}

export async function startBotUiServer(opts?: {
  port?: number;
  openBrowser?: boolean;
  watchLogPath?: string;
}) {
  const requestedPort = opts?.port ?? 3939;
  const watchLogPath = opts?.watchLogPath ?? process.env.BOT_WATCH_LOG ?? "";
  let activePort = requestedPort;
  const html = renderBotDashboardHtml();
  const sseClients = new Set<http.ServerResponse>();

  const state: UiState = {
    workflow: "pasien-empty",
    queue: ["pasien-empty"],
    queueIndex: 0,
    status: "idle",
    mode: "dry-run",
    startedAt: null,
    finishedAt: null,
    error: null,
    stats: null,
    preflight: null,
    rows: [],
    logs: [],
  };

  let activeAbort: AbortController | null = null;

  const urls = {
    simrsWebUrl: config.simrsWebUrl,
    simrsGetPasienUrl: config.simrsGetPasienUrl,
    idikBaseUrl: config.idikBaseUrl,
  };

  const broadcast = (payload: unknown) => {
    const line = `data: ${JSON.stringify(payload)}\n\n`;
    for (const client of sseClients) {
      try {
        client.write(line);
      } catch {
        sseClients.delete(client);
      }
    }
  };

  const resolveExternalSnapshot = (lock: LockInfo): LiveProgressSnapshot | null => {
    const live = readLiveProgress();
    const fromLog = watchLogPath ? parseCliLogProgress(watchLogPath, lock) : null;

    if (lock.locked && live && lock.pid && live.pid !== lock.pid) {
      return fromLog ?? live;
    }
    if (live && fromLog) {
      return new Date(fromLog.updatedAt).getTime() > new Date(live.updatedAt).getTime()
        ? fromLog
        : live;
    }
    return live ?? fromLog;
  };

  const buildPublicState = () => {
    const lock = getLockInfo();
    if (state.status === "running") {
      return {
        ...state,
        source: "ui" as const,
        externalLock: { locked: false } as LockInfo,
        urls,
      };
    }

    const ext = resolveExternalSnapshot(lock);
    const uiLastMs = state.finishedAt
      ? new Date(state.finishedAt).getTime()
      : state.startedAt
        ? new Date(state.startedAt).getTime()
        : 0;
    const extMs = ext ? new Date(ext.updatedAt).getTime() : 0;

    if (ext && (lock.locked || extMs > uiLastMs)) {
      const effectiveStatus =
        ext.status === "running" && !lock.locked ? "done" : ext.status;
      return {
        workflow: ext.workflow ?? ext.stats.workflow ?? "pasien-empty",
        status: effectiveStatus,
        mode: ext.mode,
        startedAt: ext.startedAt,
        finishedAt:
          effectiveStatus === "running" ? null : ext.finishedAt ?? ext.updatedAt,
        error: ext.error ?? null,
        stats: ext.stats,
        preflight: state.preflight,
        rows: ext.rows,
        logs: ext.logs,
        source: ext.source,
        externalLock: lock,
        urls,
      };
    }

    return {
      ...state,
      source: "ui" as const,
      externalLock: lock,
      urls,
    };
  };

  const broadcastStatus = () => {
    broadcast({
      type: "status",
      workflow: state.workflow,
      queue: state.queue,
      queueIndex: state.queueIndex,
      status: state.status,
      mode: state.mode,
      startedAt: state.startedAt,
      finishedAt: state.finishedAt,
      error: state.error,
      source: "ui",
      externalLock: getLockInfo(),
    });
  };

  const pushLog = (level: "info" | "warn" | "error", message: string) => {
    const entry: LogEntry = { at: new Date().toISOString(), level, message };
    state.logs.push(entry);
    if (state.logs.length > MAX_LOGS) state.logs.shift();
    broadcast({ type: "log", ...entry });
  };

  const handleBotEvent = (ev: FillEmptyEvent) => {
    if (ev.type === "log") {
      state.logs.push({ at: ev.at, level: ev.level, message: ev.message });
      if (state.logs.length > MAX_LOGS) state.logs.shift();
      broadcast(ev);
    } else if (ev.type === "stats") {
      state.stats = ev.stats;
      broadcast(ev);
    } else if (ev.type === "row") {
      state.rows.unshift(ev.row);
      if (state.rows.length > MAX_ROWS) state.rows.length = MAX_ROWS;
      broadcast(ev);
    } else if (ev.type === "finished") {
      state.stats = ev.stats;
      state.finishedAt = ev.at;
      state.status = ev.aborted ? "aborted" : "done";
      broadcast({ type: "stats", at: ev.at, stats: ev.stats });
      broadcastStatus();
    }
  };

  const refreshPreflight = async () => {
    const pf = await runPreflight();
    state.preflight = pf;
    broadcast({ type: "preflight", preflight: pf, urls });
    return pf;
  };

  const server = http.createServer(async (req, res) => {
    const method = req.method || "GET";
    const reqUrl = new URL(req.url || "/", `http://127.0.0.1:${activePort}`);

    if (method === "GET" && reqUrl.pathname === "/") {
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(html);
      return;
    }

    if (method === "GET" && reqUrl.pathname === "/api/state") {
      sendJson(res, 200, buildPublicState());
      return;
    }

    if (method === "GET" && reqUrl.pathname === "/api/events") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      });
      res.write(": connected\n\n");
      sseClients.add(res);
      req.on("close", () => {
        sseClients.delete(res);
      });
      return;
    }

    if (method === "POST" && reqUrl.pathname === "/api/preflight") {
      const pf = await refreshPreflight();
      sendJson(res, 200, { ok: true, preflight: pf });
      return;
    }

    if (method === "POST" && reqUrl.pathname === "/api/clear") {
      if (state.status === "running") {
        sendJson(res, 409, { ok: false, error: "Bot sedang berjalan." });
        return;
      }
      state.rows = [];
      state.logs = [];
      state.error = null;
      broadcastStatus();
      sendJson(res, 200, { ok: true });
      return;
    }

    if (method === "POST" && reqUrl.pathname === "/api/stop") {
      if (activeAbort && state.status === "running") {
        activeAbort.abort();
        pushLog("warn", "[UI] Permintaan hentikan diterima — menunggu batch aktif selesai...");
        sendJson(res, 200, { ok: true });
      } else {
        sendJson(res, 200, { ok: true, message: "Tidak ada proses aktif." });
      }
      return;
    }

    if (method === "POST" && reqUrl.pathname === "/api/start") {
      if (state.status === "running") {
        sendJson(res, 409, { ok: false, error: "Bot sudah sedang berjalan." });
        return;
      }
      const lock = getLockInfo();
      if (lock.locked) {
        sendJson(res, 409, {
          ok: false,
          error: `Bot lain masih berjalan (${lock.owner || "CLI"}, PID ${lock.pid ?? "?"}). Tunggu sampai selesai.`,
        });
        return;
      }

      const body = await readJsonBody(req);
      let workflows: BotWorkflowId[] = [];
      if (Array.isArray(body.workflows)) {
        const seen = new Set<BotWorkflowId>();
        for (const item of body.workflows) {
          if (isValidWorkflow(item) && !seen.has(item)) {
            seen.add(item);
            workflows.push(item);
          }
        }
      } else if (isValidWorkflow(body.workflow)) {
        workflows = [body.workflow];
      } else {
        workflows = ["pasien-empty"];
      }

      if (workflows.length === 0) {
        sendJson(res, 400, {
          ok: false,
          error: "Pilih minimal satu alur sinkronisasi.",
        });
        return;
      }

      const dryRun = body.dryRun !== false;
      const onlyDischarged = body.onlyDischarged !== false;
      const includeKrs = body.includeKrs !== false;
      const includeConsumable = body.includeConsumable !== false;
      if (workflows.includes("tindakan-realcost-krs") && !includeKrs && !includeConsumable) {
        sendJson(res, 400, {
          ok: false,
          error: "Pilih minimal satu target: Total KRS (krs) atau Consumable (Farmasi CATHLAB).",
        });
        return;
      }
      const limit = Number(body.limit ?? 0);
      const offset = Number(body.offset ?? 0);
      const concurrency = Number(body.concurrency ?? 6);

      state.workflow = workflows[0];
      state.queue = workflows;
      state.queueIndex = 0;
      state.status = "running";
      state.mode = dryRun ? "dry-run" : "write";
      state.startedAt = new Date().toISOString();
      state.finishedAt = null;
      state.error = null;
      state.rows = [];
      state.stats = null;
      activeAbort = new AbortController();
      broadcastStatus();

      const getRunner = (wf: BotWorkflowId) =>
        wf === "tindakan-sep-kelas"
          ? runFillKelasPembiayaan
          : wf === "tindakan-realcost-krs"
            ? runFillKrs
            : wf === "tindakan-history-accession"
              ? runFillAccession
              : runFillEmpty;

      const runQueue = async () => {
        let wasAborted = false;
        const isMulti = workflows.length > 1;
        if (isMulti) {
          pushLog(
            "info",
            `[Antrean] Menjalankan ${workflows.length} alur secara berurutan: ${workflows
              .map((w) => WORKFLOW_LABELS[w])
              .join(" → ")}`
          );
        }

        for (let i = 0; i < workflows.length; i++) {
          if (activeAbort?.signal.aborted) {
            wasAborted = true;
            break;
          }
          const wf = workflows[i];
          state.workflow = wf;
          state.queueIndex = i;
          state.stats = null;
          broadcastStatus();

          if (isMulti) {
            pushLog(
              "info",
              `[Antrean ${i + 1}/${workflows.length}] Memulai: ${WORKFLOW_LABELS[wf]} (${wf})`
            );
          }

          let stepAborted = false;
          const runner = getRunner(wf);
          await runner({
            dryRun,
            onlyDischarged,
            includeKrs,
            includeConsumable,
            limit: Number.isFinite(limit) && limit >= 0 ? limit : 0,
            offset: Number.isFinite(offset) && offset >= 0 ? offset : 0,
            concurrency: Number.isFinite(concurrency) ? concurrency : 6,
            source: "ui",
            signal: activeAbort?.signal,
            onEvent: (ev) => {
              if (ev.type === "finished") {
                state.stats = ev.stats;
                broadcast({ type: "stats", at: ev.at, stats: ev.stats });
                if (ev.aborted) stepAborted = true;
                return;
              }
              handleBotEvent(ev);
            },
          });

          if (stepAborted || activeAbort?.signal.aborted) {
            wasAborted = true;
            break;
          }
        }

        state.finishedAt = new Date().toISOString();
        state.status = wasAborted ? "aborted" : "done";
        if (isMulti) {
          pushLog(
            wasAborted ? "warn" : "info",
            wasAborted
              ? `[Antrean] Dihentikan pada alur ${state.queueIndex + 1}/${workflows.length}.`
              : `[Antrean] Semua ${workflows.length} alur selesai dijalankan.`
          );
        }
        broadcastStatus();
      };

      void runQueue()
        .catch((err) => {
          const msg = err instanceof Error ? err.message : String(err);
          state.status = "error";
          state.error = msg;
          state.finishedAt = new Date().toISOString();
          pushLog("error", `[${state.workflow}] Error: ${msg}`);
          broadcastStatus();
        })
        .finally(() => {
          activeAbort = null;
        });

      sendJson(res, 200, { ok: true });
      return;
    }

    sendJson(res, 404, { ok: false, error: "Not found" });
  });

  let lastSyncFingerprint = "";
  const lockTimer = setInterval(() => {
    if (sseClients.size === 0 || state.status === "running") return;
    const pub = buildPublicState();
    const s = pub.stats;
    const fp = [
      pub.source,
      pub.workflow,
      pub.status,
      pub.mode,
      pub.externalLock.locked ? "1" : "0",
      pub.finishedAt ?? "",
      s ? `${s.checked}/${s.targetTotal}/${s.simrsFound}/${s.patched}/${s.failed}` : "",
      pub.rows.length,
      pub.logs.length,
    ].join("|");
    if (fp !== lastSyncFingerprint) {
      lastSyncFingerprint = fp;
      broadcast({ type: "sync", ...pub });
    }
  }, 2000);
  lockTimer.unref();

  const maxAttempts = 11;
  let bound = false;

  for (let offset = 0; offset < maxAttempts; offset++) {
    const candidatePort = requestedPort + offset;
    const result = await tryListen(server, candidatePort);
    if (result === "ok") {
      activePort = candidatePort;
      bound = true;
      break;
    }

    if (offset === 0 && (await isExistingBotUiServer(candidatePort))) {
      clearInterval(lockTimer);
      const existingUrl = `http://127.0.0.1:${candidatePort}`;
      console.log(`\nKonsol Web Bot SIMRS sudah berjalan di ${existingUrl}.`);
      if (opts?.openBrowser !== false) {
        console.log("Membuka halaman konsol di browser...");
        openBrowserUrl(existingUrl);
        await new Promise((r) => setTimeout(r, 400));
      }
      return { server: null, url: existingUrl, reused: true };
    }
  }

  if (!bound) {
    clearInterval(lockTimer);
    throw new Error(
      `Port ${requestedPort} sampai ${requestedPort + maxAttempts - 1} sedang dipakai proses lain.`
    );
  }

  const url = `http://127.0.0.1:${activePort}`;
  if (activePort !== requestedPort) {
    console.log(`\nPort ${requestedPort} dipakai aplikasi lain, menggunakan port ${activePort}.`);
  }
  console.log(`\n=== Konsol Web Bot SIMRS berjalan di ${url} ===`);
  console.log("Tekan Ctrl+C untuk menutup server UI.\n");

  void refreshPreflight().catch(() => undefined);
  if (opts?.openBrowser !== false) {
    openBrowserUrl(url);
  }

  return { server, url, reused: false };
}
