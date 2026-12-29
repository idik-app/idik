import { chromium } from "playwright";
import { config } from "../config.js";

export type PacsXaStudy = {
  accessionNumber: string;
  mrn: string;
  studyDate: string;
  displayTimestamp: string;
  procedureDescription: string;
  procedureCode: string;
  imageCount: number;
  instanceEUID: string;
  status: string;
};

export function normalizeRmKey(rm: string): string {
  const digits = String(rm ?? "").replace(/\D/g, "");
  if (!digits) return String(rm ?? "").trim().toUpperCase();
  return digits.replace(/^0+/, "") || "0";
}

export function normalizeAccessionKey(acc: string): string {
  return String(acc ?? "").trim();
}

export function buildSynapseViewerUrl(
  accessionNo: string,
  baseUrl = config.pacsSynapseUrl,
): string {
  const cleanBase = baseUrl.replace(/\/$/, "");
  return `${cleanBase}/Synapse/WebQuery/Index?path=/All%20Studies/&winpass=true&filter=accessionnumber=${encodeURIComponent(
    accessionNo.trim(),
  )}`;
}

function daysBetweenIso(a: string, b: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(a) || !/^\d{4}-\d{2}-\d{2}$/.test(b)) {
    return null;
  }
  const ta = Date.parse(`${a}T00:00:00Z`);
  const tb = Date.parse(`${b}T00:00:00Z`);
  if (!Number.isFinite(ta) || !Number.isFinite(tb)) return null;
  return Math.abs(Math.round((ta - tb) / 86_400_000));
}

export function pickBestPacsXaStudy(
  studies: PacsXaStudy[],
  targetDate: string,
  maxDays = 3,
): PacsXaStudy | null {
  if (!studies.length) return null;
  const cleanTarget = String(targetDate ?? "").trim().slice(0, 10);

  let best: PacsXaStudy | null = null;
  let bestScore = -Infinity;

  for (const s of studies) {
    const diff = cleanTarget ? daysBetweenIso(s.studyDate, cleanTarget) : null;
    if (cleanTarget && diff !== null && diff > maxDays) continue;

    let score = 0;
    if (diff !== null) {
      score += 100 - diff * 25;
    }
    if (s.accessionNumber) score += 20;
    if (s.imageCount > 0) score += Math.min(s.imageCount, 10);
    if (score > bestScore) {
      bestScore = score;
      best = s;
    }
  }
  return best;
}

export class PacsXaIndex {
  readonly totalXa: number;
  readonly loadedCount: number;
  readonly byAccession = new Map<string, PacsXaStudy>();
  readonly byMrn = new Map<string, PacsXaStudy[]>();

  constructor(totalXa: number, studies: PacsXaStudy[]) {
    this.totalXa = totalXa;
    this.loadedCount = studies.length;
    for (const st of studies) {
      const acc = normalizeAccessionKey(st.accessionNumber);
      if (acc) {
        const prev = this.byAccession.get(acc);
        if (!prev || st.imageCount > prev.imageCount) {
          this.byAccession.set(acc, st);
        }
      }
      const rmKey = normalizeRmKey(st.mrn);
      if (rmKey) {
        const arr = this.byMrn.get(rmKey);
        if (arr) arr.push(st);
        else this.byMrn.set(rmKey, [st]);
      }
    }
  }

  findByAccession(acc: string): PacsXaStudy | null {
    const key = normalizeAccessionKey(acc);
    if (!key) return null;
    return this.byAccession.get(key) ?? null;
  }

  findByMrnAndDate(
    noRm: string,
    targetDate: string,
    maxDays = 3,
  ): PacsXaStudy | null {
    const rmKey = normalizeRmKey(noRm);
    if (!rmKey) return null;
    const list = this.byMrn.get(rmKey);
    if (!list?.length) return null;
    return pickBestPacsXaStudy(list, targetDate, maxDays);
  }
}

export function isPacsConfigured(): boolean {
  return Boolean(
    config.pacsSynapseUrl && config.pacsSynapseUser && config.pacsSynapsePass,
  );
}

/**
 * Login read-only ke Fujifilm Synapse PACS dan tarik seluruh indeks study XA
 * lewat API Worklist dalam batch 500 baris (sekali muat untuk seluruh run).
 */
export async function loadSynapseXaIndex(opts?: {
  onProgress?: (loaded: number, total: number) => void;
}): Promise<PacsXaIndex> {
  if (!isPacsConfigured()) {
    throw new Error(
      "Kredensial PACS belum diatur (set PACS_SYNAPSE_USER & PACS_SYNAPSE_PASS di .env).",
    );
  }

  const baseUrl = config.pacsSynapseUrl.replace(/\/$/, "");
  const userLogin = config.pacsSynapseUser.toUpperCase();
  const browser = await chromium.launch({ headless: true });

  try {
    const context = await browser.newContext({ ignoreHTTPSErrors: true });
    const page = await context.newPage();

    await page.goto(`${baseUrl}/Synapse/`, {
      waitUntil: "domcontentloaded",
      timeout: 25_000,
    });

    const userInput = page.locator('input[name="username"]').first();
    if ((await userInput.count()) > 0) {
      await userInput.fill(config.pacsSynapseUser);
      await page.locator('input[name="password"]').first().fill(config.pacsSynapsePass);
      await Promise.all([
        page.waitForLoadState("networkidle", { timeout: 25_000 }).catch(() => undefined),
        page
          .locator('button:has-text("Log In"), button[type="submit"]')
          .first()
          .click(),
      ]);
      await page.waitForTimeout(1500);
    }

    if (page.url().toLowerCase().includes("synapsesignon/sts/login")) {
      throw new Error("Login Synapse PACS gagal — periksa PACS_SYNAPSE_USER / PACS_SYNAPSE_PASS.");
    }

    // 1) Buat sesi query Worklist /Synapse/All Studies untuk modality XA
    const queryInit = await page.evaluate(
      async ({ login }: { login: string }) => {
        const res = await fetch(
          "/api/WorkflowEngine/Worklist/Query?identifier=" +
            encodeURIComponent("/Synapse/All Studies"),
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              ForceRefresh: false,
              Sorts: [{ Column: "displayTimestamp", Direction: -1 }],
              Culture: "en-US",
              UserLogin: login,
              WorklistType: 0,
              TargetDataSources: [],
              Filters: [
                {
                  Column: "procedureModality",
                  Operator: "match",
                  Value: "XA",
                  DataType: "string",
                  Group: 0,
                },
              ],
            }),
          },
        );
        return (await res.json()) as {
          SessionID?: string | null;
          NumResults?: number;
          Succeeded?: boolean;
          ErrorMessage?: string;
        };
      },
      { login: userLogin },
    );

    if (!queryInit?.Succeeded || !queryInit.SessionID) {
      throw new Error(
        `Synapse Worklist/Query XA gagal: ${queryInit?.ErrorMessage || JSON.stringify(queryInit)}`,
      );
    }

    const totalXa = Math.max(0, Number(queryInit.NumResults ?? 0));
    const sessionId = queryInit.SessionID;
    const pageSize = 500;
    const allStudies: PacsXaStudy[] = [];

    for (let offset = 0; offset < totalXa; offset += pageSize) {
      const batch = await page.evaluate(
        async ({
          sid,
          off,
          len,
          login,
        }: {
          sid: string;
          off: number;
          len: number;
          login: string;
        }) => {
          const res = await fetch(
            "/api/WorkflowEngine/Worklist/Retrieve?identifier=" +
              encodeURIComponent("/Synapse/All Studies"),
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                Length: len,
                Offset: off,
                SessionID: sid,
                Sorts: [{ Column: "displayTimestamp", Direction: -1 }],
                Culture: "en-US",
                UserLogin: login,
                WorklistType: 0,
                TargetDataSources: [],
              }),
            },
          );
          const json = (await res.json()) as {
            Records?: Array<Record<string, unknown>>;
          };
          return (json.Records || []).map((r) => {
            const ts = String(r.displayTimestamp ?? r.studyTimestamp ?? "");
            return {
              accessionNumber: String(
                r.accessionNumber ?? r.risStudyEUID ?? "",
              ).trim(),
              mrn: String(
                r.internalPatientUID ?? r.externalPatientId ?? "",
              ).trim(),
              studyDate: ts.slice(0, 10),
              displayTimestamp: ts,
              procedureDescription: String(r.procedureDescription ?? "").trim(),
              procedureCode: String(r.procedureCode ?? "").trim(),
              imageCount: Number(r.studyImageCount ?? 0) || 0,
              instanceEUID: String(r.instanceEUID ?? "").trim(),
              status: String(r.status ?? "").trim(),
            };
          });
        },
        { sid: sessionId, off: offset, len: pageSize, login: userLogin },
      );

      if (!batch.length) break;
      allStudies.push(...batch);
      opts?.onProgress?.(allStudies.length, totalXa);
    }

    return new PacsXaIndex(totalXa, allStudies);
  } finally {
    await browser.close();
  }
}
