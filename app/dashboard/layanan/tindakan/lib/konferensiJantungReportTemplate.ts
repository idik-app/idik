import type {
  KonferensiJantungData,
  TindakanJoinResult,
} from "../bridge/mapping.types";
import { displayNamaPasien, displayRm } from "./displayTindakanRow";
import { hitungUsia } from "../utils/tindakanHelpers";

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function formatTanggalIndo(raw: unknown): string {
  const s = String(raw ?? "").trim();
  if (!s) return "—";
  const ymd = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  const dt = ymd
    ? new Date(Number(ymd[1]), Number(ymd[2]) - 1, Number(ymd[3]))
    : new Date(s);
  if (!Number.isFinite(dt.getTime())) return s;
  return new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(dt);
}

function formatTanggalDdMmYyyy(raw: unknown): string {
  const s = String(raw ?? "").trim();
  if (!s) return "—";
  const ymd = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (ymd) return `${ymd[3]}-${ymd[2]}-${ymd[1]}`;
  return s;
}

export interface ParsedCoronaryVessels {
  lm: string;
  lad: string;
  lcx: string;
  rca: string;
}

export function parseCoronaryVessels(
  temuanPembuluh: string | null | undefined,
): ParsedCoronaryVessels {
  const raw = String(temuanPembuluh ?? "").trim();
  const res: ParsedCoronaryVessels = { lm: "", lad: "", lcx: "", rca: "" };
  if (!raw) return res;

  const lines = raw.split(/\r?\n/);
  let currentKey: keyof ParsedCoronaryVessels | null = null;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const match = trimmed.match(/^(LM|LAD|LCX|LCx|RCA)\s*[:\-–]\s*(.*)$/i);
    if (match) {
      const key = match[1].toLowerCase() as keyof ParsedCoronaryVessels;
      currentKey = key;
      const val = match[2].trim();
      res[key] = res[key] ? `${res[key]} ${val}` : val;
    } else if (currentKey) {
      res[currentKey] = res[currentKey]
        ? `${res[currentKey]} ${trimmed}`
        : trimmed;
    }
  }

  return res;
}

export const KOMORBIDITAS_OPTIONS = [
  "Hipertensi",
  "Diabetes Mellitus",
  "Stroke",
  "PAD",
  "PGK",
] as const;

export function detectKomorbiditas(
  faktorRisiko: string | null | undefined,
  tambahan: string[] | null | undefined,
): Set<string> {
  const active = new Set<string>(tambahan ?? []);
  const text = String(faktorRisiko ?? "").toLowerCase();
  if (!text) return active;

  if (/\b(hipertensi|ht|hypertension)\b/i.test(text)) active.add("Hipertensi");
  if (/\b(dm|diabetes|diabetes\s+mellitus)\b/i.test(text))
    active.add("Diabetes Mellitus");
  if (/\b(stroke|cva)\b/i.test(text)) active.add("Stroke");
  if (/\b(pad|peripheral\s+artery)\b/i.test(text)) active.add("PAD");
  if (/\b(pgk|ckd|gagal\s+ginjal)\b/i.test(text)) active.add("PGK");

  return active;
}

export const KESIMPULAN_KORONER_OPTIONS = [
  "CAD 1 VD",
  "CAD 2 VD",
  "CAD 3 VD",
  "LM Disease",
  "CTO",
] as const;

export function detectKesimpulanKoroner(
  kesimpulan: string | null | undefined,
  temuan: string | null | undefined,
): Set<string> {
  const combined = `${kesimpulan ?? ""} ${temuan ?? ""}`;
  const active = new Set<string>();
  if (/\bcad\s*1\s*vd\b|\b1\s*vd\b/i.test(combined)) active.add("CAD 1 VD");
  if (/\bcad\s*2\s*vd\b|\b2\s*vd\b/i.test(combined)) active.add("CAD 2 VD");
  if (/\bcad\s*3\s*vd\b|\b3\s*vd\b/i.test(combined)) active.add("CAD 3 VD");
  if (/\blm\s*disease\b|\bleft\s*main\s*disease\b/i.test(combined))
    active.add("LM Disease");
  if (/\bcto\b/i.test(combined)) active.add("CTO");
  return active;
}

export function resolveKeputusanKonferensi(
  kj: KonferensiJantungData | null | undefined,
  planMedis: string | null | undefined,
): { choice: "PCI" | "CABG" | "Lain-lain" | null; lainLain: string } {
  if (kj?.keputusan_override) {
    return {
      choice: kj.keputusan_override,
      lainLain: String(kj.keputusan_lain_lain ?? "").trim(),
    };
  }
  const text = String(planMedis ?? "");
  if (/\bcabg\b/i.test(text)) return { choice: "CABG", lainLain: "" };
  if (/\bpci\b/i.test(text)) return { choice: "PCI", lainLain: "" };
  if (text.trim()) return { choice: "Lain-lain", lainLain: text.trim() };
  return { choice: null, lainLain: "" };
}

function checkboxHtml(checked: boolean, label: string): string {
  const box = checked ? "&#9745;" : "&#9744;";
  const weight = checked ? "font-weight:bold;" : "";
  return `<span style="margin-right:14px;${weight}">${box} ${escapeHtml(label)}</span>`;
}

export function buildKonferensiJantungReportHtml(
  record: TindakanJoinResult,
): string {
  const kj = record.konferensi_jantung ?? {};
  const nama = escapeHtml(displayNamaPasien(record as any) || "—");
  const rm = escapeHtml(displayRm(record as any) || "—");
  const tglLahir = escapeHtml(
    formatTanggalDdMmYyyy(record.tgl_lahir || (record as any).tanggal_lahir),
  );

  let umurNum =
    typeof record.umur === "number" && record.umur > 0 ? record.umur : null;
  if (!umurNum) {
    const dob = String(
      record.tgl_lahir || (record as any).tanggal_lahir || "",
    ).trim();
    if (dob) {
      const calc = hitungUsia(dob);
      if (calc && calc.angka > 0) umurNum = calc.angka;
    }
  }
  const usia = umurNum != null ? `${umurNum} TH` : "—";

  const tglDca = escapeHtml(formatTanggalIndo(record.tanggal));
  const tglKonferensi = escapeHtml(
    formatTanggalIndo(kj.tanggal_konferensi || record.tanggal),
  );
  const jamKonferensi = escapeHtml(
    String(kj.jam_konferensi || record.fast_track_time_out || "").trim() ||
      "..........",
  );
  const operator = escapeHtml(String(record.dokter ?? "").trim() || "—");
  const diagnosis = escapeHtml(String(record.diagnosa ?? "").trim() || "—");

  const komorbiditas = detectKomorbiditas(
    record.faktor_risiko,
    kj.komorbiditas_tambahan,
  );
  const vessels = parseCoronaryVessels(record.temuan_pembuluh);
  const kesimpulanSet = detectKesimpulanKoroner(
    record.kesimpulan_laporan,
    record.temuan_pembuluh,
  );
  const keputusan = resolveKeputusanKonferensi(kj, record.plan_medis);

  const lvef = escapeHtml(String(kj.lvef_biplane ?? "").trim() || "—");
  const syntaxPci = escapeHtml(String(kj.syntax_score_pci ?? "").trim() || "—");
  const syntaxCabg = escapeHtml(
    String(kj.syntax_score_cabg ?? "").trim() || "—",
  );
  const euroScore = escapeHtml(String(kj.euro_score ?? "").trim() || "—");
  const graceScore = String(kj.grace_score ?? "").trim();
  const dpjpBtkv = escapeHtml(
    String(kj.dpjp_btkv ?? "").trim() || "........................................",
  );
  const dpjpIntervensi = escapeHtml(
    String(kj.dpjp_intervensi || record.dokter || "").trim() ||
      "........................................",
    String(kj.dpjp_intervensi || record.dokter || "")
      .replace(/,\s*kardiologi\s*$/i, "")
      .trim() || "........................................",
  );

  const logoUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}/logo-surabaya.png`
      : "/logo-surabaya.png";

  return `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <title>Konferensi Jantung - ${rm}</title>
  <style>
    @page { margin: 12mm 16mm; }
    * { box-sizing: border-box; }
    html, body {
      width: 100%;
      margin: 0;
      padding: 0;
      background: #fff;
      color: #000;
      font-family: "Times New Roman", Times, serif;
      font-size: 11.5pt;
      line-height: 1.45;
    }
    .page-wrap {
      width: 100%;
      max-width: 100%;
      margin: 0 auto;
    }
    .kop-wrap {
      border-bottom: 2.5px solid #000;
      padding-bottom: 8px;
      margin-bottom: 12px;
    }
    .kop-inner {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 14px;
    }
    .kop-logo {
      width: 62px;
      height: auto;
      display: block;
      object-fit: contain;
      flex-shrink: 0;
    }
    .kop-text {
      text-align: center;
    }
    .kop-title { font-weight: bold; font-size: 12.5pt; line-height: 1.3; }
    .kop-sub { font-size: 10.5pt; line-height: 1.3; }
    .info-table { width: 100%; border-collapse: collapse; margin-bottom: 12px; }
    .info-table td { padding: 2.5px 4px; vertical-align: top; }
    .info-label { white-space: nowrap; }
    .section { margin-bottom: 10px; page-break-inside: avoid; }
    .section-title { font-weight: normal; margin-bottom: 2px; }
    .vessel-table { width: 100%; border-collapse: collapse; margin-top: 2px; margin-bottom: 4px; }
    .vessel-table td { padding: 1.5px 4px 1.5px 0; vertical-align: top; }
    .vessel-label { width: 52px; font-weight: bold; }
    .tim-wrap { page-break-inside: avoid; margin-top: 16px; }
    .tim-title {
      text-align: center;
      font-weight: bold;
      color: #1d4ed8;
      margin-bottom: 6px;
      text-transform: uppercase;
    }
    .sig-table { width: 100%; border-collapse: collapse; margin-top: 6px; }
    .sig-table td { width: 50%; text-align: center; vertical-align: top; padding: 0 8px; }
    .sig-space { height: 56px; }
    .footnote { margin-top: 14px; font-size: 9.5pt; }
    @media print {
      html, body {
        -webkit-print-color-adjust: exact;
        print-color-adjust: exact;
      }
    }
  </style>
</head>
<body>
  <div class="page-wrap">
  <div class="kop-wrap">
    <div class="kop-inner">
      <img src="${logoUrl}" alt="Logo RSUD dr. M. Soewandhie" class="kop-logo" />
      <div class="kop-text">
        <div class="kop-title">PEMERINTAH KOTA SURABAYA</div>
        <div class="kop-title">RSUD dr. M. SOEWANDHIE</div>
        <div class="kop-sub">Jalan Tambak Rejo No. 45-47 Telp. (031) 3717141, 3725905</div>
        <div class="kop-title">SURABAYA</div>
      </div>
    </div>
  </div>

  <table class="info-table">
    <tr>
      <td class="info-label" style="width:22%;">Nama Pasien</td>
      <td style="width:32%;">: <strong>${nama}</strong></td>
      <td class="info-label" style="width:20%;">Tanggal DCA</td>
      <td style="width:26%;">: <strong>${tglDca}</strong></td>
    </tr>
    <tr>
      <td class="info-label">Tanggal Lahir</td>
      <td colspan="3">: <strong>${tglLahir}</strong></td>
    </tr>
    <tr>
      <td class="info-label">Operator</td>
      <td colspan="3">: <strong>${operator}</strong></td>
    </tr>
    <tr>
      <td class="info-label">Usia</td>
      <td>: <strong>${usia}</strong></td>
      <td class="info-label">Tanggal Konferensi</td>
      <td>: <strong>${tglKonferensi}</strong></td>
    </tr>
    <tr>
      <td class="info-label">Nomor Rekam Medis</td>
      <td>: <strong>${rm}</strong></td>
      <td class="info-label">Diagnosis Medis</td>
      <td>: <strong>${diagnosis}</strong></td>
    </tr>
  </table>

  <div class="section">
    <div class="section-title">1. GEJALA KLINIS</div>
    <div>
      Angina &nbsp;
      ${checkboxHtml(kj.angina_ccs === "CCS I", "CCS I")}
      ${checkboxHtml(kj.angina_ccs === "CCS II", "CCS II")}
      ${checkboxHtml(kj.angina_ccs === "CCS III", "CCS III")}
      ${checkboxHtml(kj.angina_ccs === "CCS IV", "CCS IV")}
    </div>
  </div>

  <div class="section">
    <div class="section-title">2. KAPASITAS FUNGSIONAL</div>
    <div>
      ${checkboxHtml(kj.nyha_class === "NYHA I", "NYHA I")}
      ${checkboxHtml(kj.nyha_class === "NYHA II", "NYHA II")}
      ${checkboxHtml(kj.nyha_class === "NYHA III", "NYHA III")}
      ${checkboxHtml(kj.nyha_class === "NYHA IV", "NYHA IV")}
    </div>
  </div>

  <div class="section">
    <div class="section-title">3. KOMORBIDITAS</div>
    <div>
      ${KOMORBIDITAS_OPTIONS.map((item) => checkboxHtml(komorbiditas.has(item), item)).join("")}
    </div>
  </div>

  <div class="section">
    <div class="section-title">4. ANGIOGRAFI KORONER</div>
    <table class="vessel-table">
      <tr><td class="vessel-label">LM</td><td>: ${escapeHtml(vessels.lm || "—")}</td></tr>
      <tr><td class="vessel-label">LAD</td><td>: ${escapeHtml(vessels.lad || "—")}</td></tr>
      <tr><td class="vessel-label">LCX</td><td>: ${escapeHtml(vessels.lcx || "—")}</td></tr>
      <tr><td class="vessel-label">RCA</td><td>: ${escapeHtml(vessels.rca || "—")}</td></tr>
    </table>
    <div>
      Kesimpulan :
      ${KESIMPULAN_KORONER_OPTIONS.map((item) => checkboxHtml(kesimpulanSet.has(item), item)).join("")}
    </div>
  </div>

  <div class="section">
    <div class="section-title">5. EKOKARDIOGRAFI</div>
    <div>LVEF (Biplane) : ${lvef}${lvef !== "—" && !lvef.includes("%") ? " %" : ""}</div>
  </div>

  <div class="section">
    <div>6. SYNTAX Score II : PCI ${syntaxPci} &nbsp; CABG ${syntaxCabg}</div>
  </div>

  <div class="section">
    <div>7. EURO Score : ${euroScore}${euroScore !== "—" && !euroScore.includes("%") ? "%" : ""}${graceScore ? ` &nbsp; | &nbsp; GRACE Score : ${escapeHtml(graceScore)}` : ""}</div>
  </div>

  <div class="section">
    <div class="section-title">KEPUTUSAN KONFERENSI</div>
    <div>${checkboxHtml(keputusan.choice === "PCI", "PCI (Percutaneous Coronary Intervention)")}</div>
    <div>${checkboxHtml(keputusan.choice === "CABG", "CABG (Coronary Artery Bypass Grafting)")}</div>
    <div>${checkboxHtml(keputusan.choice === "Lain-lain", `Lain-lain : ${keputusan.lainLain || "...................................................."}`)}</div>
  </div>

  ${
    kj.catatan_tambahan
      ? `<div class="section"><div><strong>Catatan Tambahan:</strong> ${escapeHtml(kj.catatan_tambahan)}</div></div>`
      : ""
  }

  <div class="tim-wrap">
    <div class="tim-title">TIM KONFERENSI JANTUNG</div>
    <div style="text-align:right;margin-right:8%;margin-bottom:6px;">
      <div>Surabaya, <strong>${tglKonferensi}</strong></div>
      <div>Jam ${jamKonferensi} WIB</div>
    </div>

    <table class="sig-table">
      <tr>
        <td>
          <div>DPJP Bedah Torak dan Kardiovaskular</div>
          <div class="sig-space"></div>
          <div>( ${dpjpBtkv} )</div>
        </td>
        <td>
          <div>DPJP Kardiologi Intervensi</div>
          <div class="sig-space"></div>
          <div>( ${dpjpIntervensi} )</div>
        </td>
      </tr>
    </table>

    <div class="footnote">&#9744; Centang salah satu yang dipilih</div>
  </div>
  </div>
</body>
</html>`;
}
