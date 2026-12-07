import { saveAs } from "file-saver";
import * as XLSX from "xlsx";
import type { TindakanJoinResult } from "../bridge/mapping.types";
import { wrapReportHtmlDocument } from "./tindakanReportTemplates";
import {
  displayNamaPasien,
  displayRm,
  formatJenisKelaminDisplay,
  normalizeJenisKelamin,
} from "./displayTindakanRow";
import {
  fluoroSecondsFromApiValue,
  formatFluoroSecondsToHms,
} from "@/lib/tindakan/fluoroTimeFormat";
import { formatWaktuDisplay } from "@/lib/tindakan/waktuRangeFormat";
import {
  formatCekObatReportCell,
  formatLogBarangReportCell,
  toBoolCek,
} from "@/lib/tindakan/cekObatPemakaianBridge";
import { hitungUsia } from "../utils/tindakanHelpers";

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function formatRupiah(num: number): string {
  return new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: "IDR",
    maximumFractionDigits: 0,
  }).format(num);
}

export function parseSubPemakaian(txt: string) {
  if (!txt) return { konsolidasi: "", nonKonsolidasi: "", stent: "", balloon: "", lainnya: "" };
  const lines = txt.split("\n").map(l => l.trim()).filter(Boolean);
  
  const stents: string[] = [];
  const balloons: string[] = [];
  const konsolidasi: string[] = [];
  const nonKonsolidasi: string[] = [];
  const lainnya: string[] = [];

  const KONSOLIDASI_KEYWORDS = [
    "argon", "tawada", "dipa", "xience", "onyx", "promus", "synergy", 
    "emerge", "revass", "supraflex", "promus premier", "resolute onyx"
  ];
  
  const NON_KONSOLIDASI_KEYWORDS = [
    "wikaton", "tripatria", "genoss", "supraflex", "sapphire", "simpass"
  ];

  lines.forEach(line => {
    const l = line.toLowerCase();
    
    // Check if stent
    if (l.includes("stent")) {
      stents.push(line);
    } 
    // Check if balloon
    else if (l.includes("balloon") || l.includes("ballon")) {
      balloons.push(line);
    }

    // Check distributor categories
    let isConsolidated = false;
    for (const kw of KONSOLIDASI_KEYWORDS) {
      if (l.includes(kw)) {
        konsolidasi.push(line);
        isConsolidated = true;
        break;
      }
    }

    if (!isConsolidated) {
      let isNonConsolidated = false;
      for (const kw of NON_KONSOLIDASI_KEYWORDS) {
        if (l.includes(kw)) {
          nonKonsolidasi.push(line);
          isNonConsolidated = true;
          break;
        }
      }
      if (!isNonConsolidated && !l.includes("stent") && !l.includes("balloon") && !l.includes("ballon")) {
        lainnya.push(line);
      }
    }
  });

  return {
    stent: stents.join(", "),
    balloon: balloons.join(", "),
    konsolidasi: konsolidasi.join(", "),
    nonKonsolidasi: nonKonsolidasi.join(", "),
    lainnya: lainnya.join(", ")
  };
}

export const ALL_COLUMNS_MAP: Record<string, string> = {
  tanggal: "Tanggal Tindakan",
  no_rm: "No. RM",
  nama_pasien: "Nama Pasien",
  jenis_kelamin: "Jenis Kelamin",
  tgl_lahir: "Tgl Lahir",
  umur: "Umur",
  alamat: "Alamat",
  no_telp: "No. Telp",
  rs_perujuk: "RS Perujuk",
  ruangan: "Ruangan",
  cath: "Cathlab Slot",
  dokter: "Dokter Operator",
  dokter_anestesi: "Dokter Anestesi",
  ppds: "PPDS",
  asisten: "Asisten",
  sirkuler: "Sirkuler",
  logger: "Logger",
  tindakan: "Prosedur Utama (Detail)",
  tanggal_tindakan: "Tanggal Tindakan",
  kategori: "Kelompok Kasus (Grup)",
  target_lesion: "Target Lesion",
  temuan_pembuluh: "Detail Anatomi (LM, LAD, RCA, dll)",
  kesimpulan_laporan: "Hasil Akhir (Temuan Medis)",
  plan_medis: "Rencana Lanjutan (Plan)",
  cek_ntg_cedocard: "NTG / Cedocard",
  cek_heparin: "Heparin",
  cek_lain: "Lain",
  log_barang_klinis: "Log barang / obat",
  diagnosa: "Diagnosa Klinis (Awal)",
  faktor_risiko: "Faktor Risiko",
  severity_level: "Severity Level",
  hasil_lab_ppm: "Hasil Lab PPM",
  total_kontras: "Kontras Total (ml)",
  pci_report_link: "Link Laporan (Google Docs)",
  is_fast_track: "Status Fast-Track",
  pasien_datang_igd: "Waktu Pasien Tiba di IGD",
  door_to_balloon: "Waktu Door-to-Balloon (Cathlab)",
  total_waktu_fast_track: "Total Waktu Fast-Track",
  fast_track_sign_in: "Sign In Fast-Track",
  fast_track_time_out: "Time Out Fast-Track",
  fast_track_sign_out: "Sign Out Fast-Track",
  fluoro_time: "Fluoro Time",
  dose: "Air Kerma (mGy)",
  air_kerma: "Air Kerma (mGy)",
  dap_dose: "DAP (mGy·cm)",
  kv: "kV",
  ma: "mA",
  accession_no: "Accession No",
  pembiayaan: "Pembiayaan",
  kelas_pembiayaan: "Kelas Pembiayaan",
  tarif_tindakan: "Tarif Tindakan",
  consumable: "Consumable",
  total: "Perolehan BPJS",
  krs: "Total KRS",
  selisih: "Selisih (Perolehan BPJS − Total KRS)",
  pemakaian: "Pemakaian (Teks) / Semua Alkes",
  pemakaian_konsolidasi: "Alkes Konsolidasi",
  pemakaian_non_konsolidasi: "Alkes Non-Konsolidasi",
  pemakaian_stent: "Alkes Stent",
  pemakaian_balloon: "Alkes Balloon",
  pemakaian_lainnya: "Alkes Lainnya",
  asmed: "Asmed",
  resume_erm: "Resume e-RM",
  sjp: "SJP",
  berkas_laporan: "Berkas Laporan",
  consumable_kelengkapan: "Kelengkapan Consumable",
  billing_simrs: "Billing SIMRS",
  pj_laporan: "PJ Laporan",
  operan_ranap: "Operan dengan Ranap",
  status: "Status Tindakan",
  status_keterangan: "Keterangan Status / Batal",
  status_duplikat: "Status Duplikat",
  kelas: "Kelas Perawatan",
  lama_perawatan: "Lama Perawatan",
  level: "Level",
  perolehan: "Perolehan",
  resume: "Resume Medis",
  created_at: "Tanggal Dibuat",
  updated_at: "Tanggal Diperbarui",
  inserted_at: "Waktu Input Sistem",
  id: "ID Tindakan (DB)",
  pasien_id: "ID Pasien (DB)",
  sheet_id: "ID Upload Sheet",
  waktu: "Waktu",
  no: "No. Urut",
  keterangan: "Keterangan",
};

function parseNumericValue(val: unknown): number | null {
  if (typeof val === "number" && Number.isFinite(val)) return val;
  if (typeof val === "string" && val.trim() !== "") {
    const cleaned = val
      .trim()
      .replace(/^rp\.?\s*/i, "")
      .replace(/,-\s*$/i, "")
      .trim()
      .replace(/\s/g, "")
      .replace(/\./g, "")
      .replace(/,/g, ".");
    if (!cleaned) return null;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function formatRupiahKrs(val: unknown): string {
  if (val === null || val === undefined || val === "") return "—";
  const num = parseNumericValue(val);
  if (num != null) {
    return `Rp ${num.toLocaleString("id-ID")},-`;
  }
  const str = String(val).trim();
  return str || "—";
}

export function formatPasienReportCell(row: TindakanJoinResult, key: string): string {
  switch (key) {
    case "tanggal":
    case "tanggal_tindakan":
      return row.tanggal || "—";
    case "waktu":
      return formatWaktuDisplay(row.waktu) || "—";
    case "no_rm":
      return displayRm(row as any) || "—";
    case "nama_pasien":
      return displayNamaPasien(row as any) || "—";
    case "jenis_kelamin":
      return formatJenisKelaminDisplay(normalizeJenisKelamin(row.jenis_kelamin)) || "—";
    case "tgl_lahir":
      return row.tgl_lahir || (row as any).tanggal_lahir || "—";
    case "umur": {
      let umurVal: number | null = null;
      if (typeof row.umur === "number" && !isNaN(row.umur) && row.umur > 0) {
        umurVal = Math.trunc(row.umur);
      } else if (typeof row.umur === "string") {
        const parsed = parseInt(row.umur, 10);
        if (!isNaN(parsed) && parsed > 0) umurVal = parsed;
      }

      if (!umurVal) {
        const rawUsia = (row as any).usia;
        if (typeof rawUsia === "number" && !isNaN(rawUsia) && rawUsia > 0) {
          umurVal = Math.trunc(rawUsia);
        } else if (typeof rawUsia === "string") {
          const parsed = parseInt(rawUsia, 10);
          if (!isNaN(parsed) && parsed > 0) umurVal = parsed;
        }
      }

      // Fallback 1: Hitung dari tgl_lahir / tanggal_lahir baris tindakan
      if (!umurVal) {
        const dob = String(row.tgl_lahir || (row as any).tanggal_lahir || "").trim();
        if (dob) {
          const calc = hitungUsia(dob);
          if (calc && calc.angka > 0) {
            umurVal = calc.angka;
          }
        }
      }

      // Fallback 2: Cek apakah ada di catatan pemakaian (misal: "Lahir: 12/3/64" atau "Lahir: YYYY-MM-DD")
      if (!umurVal && typeof row.pemakaian === "string") {
        const m = row.pemakaian.match(/Lahir:\s*([^\n·,]+)/i);
        if (m && m[1]) {
          const calc = hitungUsia(m[1].trim());
          if (calc && calc.angka > 0) {
            umurVal = calc.angka;
          }
        }
      }

      return umurVal != null && umurVal > 0 ? `${umurVal} Thn` : "—";
    }
    case "alamat":
      return row.alamat || "—";
    case "no_telp":
      return row.no_telp || "—";
    case "rs_perujuk":
      return row.rs_perujuk || "—";
    case "ruangan":
      return row.ruangan || "—";
    case "cath":
      return row.cath || "—";
    case "dokter":
      return row.dokter || "—";
    case "dokter_anestesi":
      return row.dokter_anestesi || "—";
    case "ppds":
      return row.ppds || "—";
    case "asisten":
      return row.asisten || "—";
    case "sirkuler":
      return row.sirkuler || "—";
    case "logger":
      return row.logger || "—";
    case "tindakan":
      return row.tindakan || "—";
    case "kategori":
      return row.kategori || "—";
    case "target_lesion":
      return row.target_lesion || "—";
    case "temuan_pembuluh":
      return row.temuan_pembuluh || "—";
    case "kesimpulan_laporan":
      return row.kesimpulan_laporan || "—";
    case "plan_medis":
      return row.plan_medis || "—";
    case "cek_ntg_cedocard":
      return formatCekObatReportCell({
        checked: toBoolCek(row.cek_ntg_cedocard),
        ket: row.cek_ntg_cedocard_ket,
        jam: row.cek_ntg_cedocard_jam,
        oleh: row.cek_ntg_cedocard_oleh,
      });
    case "cek_heparin":
      return formatCekObatReportCell({
        checked: toBoolCek(row.cek_heparin),
        ket: row.cek_heparin_ket,
        jam: row.cek_heparin_jam,
        oleh: row.cek_heparin_oleh,
      });
    case "cek_lain":
      return formatCekObatReportCell({
        checked: toBoolCek(row.cek_lain),
        ket: row.cek_lain_ket,
        jam: row.cek_lain_jam,
        oleh: row.cek_lain_oleh,
      });
    case "log_barang_klinis":
      return formatLogBarangReportCell(row.log_barang_klinis);
    case "diagnosa":
      return row.diagnosa || "—";
    case "faktor_risiko":
      return row.faktor_risiko || "—";
    case "severity_level":
      return row.severity_level || "—";
    case "hasil_lab_ppm":
      return row.hasil_lab_ppm || "—";
    case "total_kontras":
      return row.total_kontras || "—";
    case "pci_report_link":
      return row.pci_report_link || "—";
    case "is_fast_track":
      return row.is_fast_track ? "Ya" : "Tidak";
    case "pasien_datang_igd":
      return row.pasien_datang_igd || "—";
    case "door_to_balloon":
      return row.door_to_balloon || "—";
    case "total_waktu_fast_track":
      return row.total_waktu_fast_track || "—";
    case "fast_track_sign_in":
      return row.fast_track_sign_in || "—";
    case "fast_track_time_out":
      return row.fast_track_time_out || "—";
    case "fast_track_sign_out":
      return row.fast_track_sign_out || "—";
    case "fluoro_time": {
      const sec = fluoroSecondsFromApiValue(row.fluoro_time);
      if (sec != null) return formatFluoroSecondsToHms(sec) || "—";
      return row.fluoro_time != null ? String(row.fluoro_time) : "—";
    }
    case "dose":
    case "air_kerma": {
      const doseVal = row.dose ?? (row as any).air_kerma;
      return doseVal != null && String(doseVal).trim() !== ""
        ? `${doseVal} mGy`
        : "—";
    }
    case "dap_dose": {
      const dapVal = row.dap_dose ?? row.dap_gy_cm2;
      return dapVal != null && String(dapVal).trim() !== ""
        ? `${dapVal} mGy·cm`
        : "—";
    }
    case "dap_gy_cm2":
      return row.dap_gy_cm2 != null ? `${row.dap_gy_cm2} Gy·cm²` : "—";
    case "kv":
      return row.kv != null ? `${row.kv} kV` : "—";
    case "ma":
      return row.ma != null ? `${row.ma} mA` : "—";
    case "accession_no":
      return row.accession_no || "—";
    case "pembiayaan":
      return row.pembiayaan || "—";
    case "kelas_pembiayaan":
      return row.kelas_pembiayaan || "—";
    case "tarif_tindakan": {
      const n = parseNumericValue(row.tarif_tindakan);
      return n != null ? formatRupiah(n) : "—";
    }
    case "consumable": {
      const n = parseNumericValue(row.consumable);
      return n != null ? formatRupiah(n) : "—";
    }
    case "total": {
      const n = parseNumericValue(row.total);
      return n != null ? formatRupiah(n) : "—";
    }
    case "krs":
      return formatRupiahKrs(row.krs);
    case "selisih": {
      const n = parseNumericValue(row.selisih);
      return n != null ? formatRupiah(n) : "—";
    }
    case "pemakaian":
      return row.pemakaian || "—";
    case "pemakaian_konsolidasi":
      return parseSubPemakaian(row.pemakaian || "").konsolidasi || "—";
    case "pemakaian_non_konsolidasi":
      return parseSubPemakaian(row.pemakaian || "").nonKonsolidasi || "—";
    case "pemakaian_stent":
      return parseSubPemakaian(row.pemakaian || "").stent || "—";
    case "pemakaian_balloon":
      return parseSubPemakaian(row.pemakaian || "").balloon || "—";
    case "pemakaian_lainnya":
      return parseSubPemakaian(row.pemakaian || "").lainnya || "—";
    case "asmed":
      return row.asmed || "—";
    case "resume_erm":
      return row.resume_erm || "—";
    case "sjp":
      return row.sjp || "—";
    case "berkas_laporan":
      return row.berkas_laporan || "—";
    case "consumable_kelengkapan":
      return row.consumable_kelengkapan || "—";
    case "billing_simrs":
      return row.billing_simrs || "—";
    case "pj_laporan":
      return row.pj_laporan || "—";
    case "operan_ranap":
      return row.operan_ranap || "—";
    case "status":
      return row.status || "—";
    case "status_keterangan":
      return row.status_keterangan || "—";
    case "status_duplikat":
      return row.status_duplikat || "—";
    case "kelas":
      return row.kelas || "—";
    case "lama_perawatan":
      return row.lama_perawatan != null ? `${row.lama_perawatan} Hari` : "—";
    case "level":
      return row.level || "—";
    case "perolehan":
      return row.perolehan || "—";
    case "resume":
      return row.resume || "—";
    case "created_at":
      return row.created_at ? new Date(row.created_at).toLocaleDateString("id-ID") : "—";
    case "updated_at":
      return row.updated_at ? new Date(row.updated_at).toLocaleDateString("id-ID") : "—";
    case "inserted_at":
      return row.inserted_at ? new Date(row.inserted_at).toLocaleDateString("id-ID") : "—";
    case "keterangan":
      return row.keterangan || "—";
    default:
      return (row as any)[key] != null ? String((row as any)[key]) : "—";
  }
}

export function buildPasienReportHtml(opts: {
  dateRange: string;
  rows: readonly TindakanJoinResult[];
  visibleColumns: string[];
}): string {
  const activeCols = opts.visibleColumns.length > 0 ? opts.visibleColumns : ["tanggal", "no_rm", "nama_pasien", "dokter", "tindakan", "pembiayaan", "status"];
  
  const headersHtml = activeCols
    .map(key => `<th style="border: 1px solid #cbd5e1; padding: 8px; text-align: left; font-size: 11px;">${escapeHtml(ALL_COLUMNS_MAP[key] || key.toUpperCase())}</th>`)
    .join("\n");

  const bodyRows = opts.rows
    .map((row, index) => {
      const cellsHtml = activeCols
        .map(key => {
          const val = formatPasienReportCell(row, key);
          const isBold = key === "nama_pasien" || key === "no_rm";
          return `<td style="border: 1px solid #cbd5e1; padding: 6px 8px; font-size: 11px; ${isBold ? "font-weight: bold;" : ""}">
            ${escapeHtml(val)}
          </td>`;
        })
        .join("\n");

      return `<tr>
        <td class="num" style="border: 1px solid #cbd5e1; padding: 6px 8px; font-size: 11px; text-align: center; color: #64748b;">${index + 1}</td>
        ${cellsHtml}
      </tr>`;
    })
    .join("\n");

  const table = `<table style="width: 100%; border-collapse: collapse; margin-top: 15px; font-family: sans-serif;">
    <thead>
      <tr style="background-color: #f1f5f9; color: #1e293b;">
        <th style="border: 1px solid #cbd5e1; padding: 8px; text-align: center; font-size: 11px; width: 40px;">NO</th>
        ${headersHtml}
      </tr>
    </thead>
    <tbody>
      ${bodyRows || `<tr><td colspan="${activeCols.length + 1}" style="border: 1px solid #cbd5e1; padding: 12px; text-align: center; font-style: italic; color: #64748b;">Tidak ada data.</td></tr>`}
    </tbody>
  </table>`;

  return wrapReportHtmlDocument({
    title: "LAPORAN PASIEN CATHLAB",
    subtitleLines: [`Periode: ${opts.dateRange}`],
    bodyInnerHtml: table,
  });
}

export function buildPasienReportWhatsAppText(opts: {
  dateRange: string;
  rows: readonly TindakanJoinResult[];
  activeFilters?: string[];
}): string {
  const lines = [
    `*LAPORAN PASIEN CATHLAB*`,
    `Periode: ${opts.dateRange}`,
  ];

  if (opts.activeFilters && opts.activeFilters.length > 0) {
    lines.push(...opts.activeFilters);
  }

  lines.push(
    "",
    `Total: ${opts.rows.length} Pasien`
  );

  return lines.join("\n");
}

function sanitizeExcelCell(val: unknown): string {
  // Hapus karakter kontrol XML 1.0 ilegal dan trim newline awal agar sel tidak tampak kosong di Excel
  const cleaned = String(val ?? "")
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
    .replace(/\r\n/g, "\n")
    .trim();
  if (!cleaned) return "—";
  // Batas maksimal karakter per sel Excel (.xlsx) adalah 32.767
  return cleaned.length > 32767 ? `${cleaned.slice(0, 32764)}...` : cleaned;
}

export function downloadPasienReportExcel(opts: {
  dateRange: string;
  rows: readonly TindakanJoinResult[];
  filename: string;
  visibleColumns: string[];
}): void {
  const activeCols =
    opts.visibleColumns.length > 0
      ? Array.from(new Set(opts.visibleColumns))
      : ["tanggal", "no_rm", "nama_pasien", "dokter", "tindakan", "pembiayaan", "status"];

  const headers = ["No", ...activeCols.map((key) => ALL_COLUMNS_MAP[key] || key)];
  const body = opts.rows.map((row, index) => [
    index + 1,
    ...activeCols.map((key) => sanitizeExcelCell(formatPasienReportCell(row, key))),
  ]);

  const ws = XLSX.utils.aoa_to_sheet([headers, ...body]);

  ws["!cols"] = headers.map((header, colIdx) => {
    let maxLen = header.length;
    body.forEach((rowArr) => {
      const valStr = String(rowArr[colIdx] ?? "");
      const longestLine = valStr
        .split("\n")
        .reduce((max, line) => Math.max(max, line.length), 0);
      if (longestLine > maxLen) maxLen = longestLine;
    });
    return { wch: Math.min(maxLen + 3, 50) };
  });

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Laporan Pasien");
  const excelBuffer = XLSX.write(wb, { bookType: "xlsx", type: "array" });
  const finalBlob = new Blob([excelBuffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  saveAs(finalBlob, `${opts.filename}.xlsx`);
}

export function buildCoronaryAngiographyReportRm20cHtml(row: TindakanJoinResult): string {
  const nama = escapeHtml(displayNamaPasien(row as any) || "—");
  const rm = escapeHtml(displayRm(row as any) || "—");
  const dob = escapeHtml(row.tgl_lahir || (row as any).tanggal_lahir || "—");
  let calculatedUmur = typeof row.umur === "number" && row.umur > 0 ? row.umur : null;
  if (!calculatedUmur) {
    const dobStr = String(row.tgl_lahir || (row as any).tanggal_lahir || "").trim();
    if (dobStr) {
      const calc = hitungUsia(dobStr);
      if (calc && calc.angka > 0) calculatedUmur = calc.angka;
    }
  }
  const umur = calculatedUmur != null && calculatedUmur > 0 ? `${calculatedUmur} TH` : "";
  const jk = escapeHtml(row.jenis_kelamin || "LAKI-LAKI");
  const status = escapeHtml(row.kelas_pembiayaan || row.pembiayaan || "BPJS");
  const alamat = escapeHtml(row.alamat || "—");
  const telp = escapeHtml(row.no_telp || "—");
  const dokter = escapeHtml(row.dokter || "—");
  const tindakan = escapeHtml(row.tindakan || "CORONARY ANGIOGRAPHY");
  const tanggal = escapeHtml(row.tanggal || "—");
  const temuan = escapeHtml(row.temuan_pembuluh || row.kesimpulan_laporan || "");
  const pemakaian = escapeHtml(row.pemakaian || "");
  const skemaUrl = row.skema_koroner_url;

  const notesText = [pemakaian, temuan].filter(Boolean).join("\n\n") || "- Tidak ada catatan alat / prosedur.";

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>CORONARY ANGIOGRAPHY REPORT - ${rm}</title>
  <style>
    @page { size: A4; margin: 10mm; }
    body { font-family: 'Times New Roman', Times, serif; color: #000; background: #fff; margin: 0; padding: 0; font-size: 11px; }
    .border-box { border: 2px solid #000; padding: 8px; margin-bottom: 12px; }
    .header-table { width: 100%; border-collapse: collapse; }
    .header-table td { vertical-align: top; font-size: 10px; }
    .title-center { text-align: center; font-size: 18px; font-weight: bold; margin: 15px 0 10px 0; text-transform: uppercase; letter-spacing: 1px; }
    .diagram-container { text-align: center; margin-top: 5px; }
    .diagram-img { max-width: 100%; max-height: 520px; object-fit: contain; }
    .notes-box { font-family: sans-serif; font-size: 10px; background: #f8fafc; border: 1px solid #ccc; padding: 8px; border-radius: 4px; }
    .footer-table { width: 100%; margin-top: 30px; border-collapse: collapse; font-size: 11px; }
    @media print {
      body { margin: 0; }
      .no-print { display: none; }
    }
  </style>
</head>
<body>
  <!-- Top Header Box RM 20c -->
  <div class="border-box">
    <table class="header-table">
      <tr>
        <td style="width: 55%; border-right: 1px solid #000; padding-right: 8px;">
          <div style="font-weight: bold; font-size: 11px;">PEMERINTAH KOTA SURABAYA</div>
          <div style="font-weight: bold; font-size: 12px;">RUMAH SAKIT UMUM DAERAH dr. MOHAMAD SOEWANDHIE</div>
          <div style="font-size: 9px;">JL. TAMBAK REJO NO 45-47 TELP. 031 3717141, 3725905</div>
          <div style="font-weight: bold; font-size: 11px; margin-top: 4px;">CORONARY ANGIOGRAPHY REPORT</div>
        </td>
        <td style="width: 45%; padding-left: 8px; position: relative;">
          <div style="position: absolute; right: 0; top: -4px; font-weight: bold; font-size: 10px;">RM 20c</div>
          <div><strong>NAMA / REG :</strong> ${nama} / ${rm}</div>
          <div><strong>DOB / JK :</strong> ${dob} ${umur ? `(${umur})` : ""} / ${jk}</div>
          <div><strong>STATUS :</strong> ${status}</div>
          <div><strong>ALAMAT :</strong> ${alamat}</div>
          <div><strong>TELP :</strong> ${telp}</div>
          <div><strong>DOKTER :</strong> ${dokter}</div>
          <div><strong>TINDAKAN :</strong> ${tindakan} (${tanggal})</div>
        </td>
      </tr>
    </table>
  </div>

  <!-- Title -->
  <div class="title-center">CORONARY ANGIOGRAPHY REPORT</div>

  <!-- Layout Section: Right Procedural Notes + Central Diagram -->
  <table style="width: 100%; border-collapse: collapse;">
    <tr>
      <td style="vertical-align: top; width: 68%;">
        <div class="diagram-container">
          ${skemaUrl ? `<img src="${skemaUrl}" class="diagram-img" alt="Skema Koroner" />` : `<div style="padding: 60px; border: 1px dashed #ccc; color: #888; border-radius: 8px;">[ Skema Koroner Belum Diarsir ]</div>`}
        </div>
      </td>
      <td style="vertical-align: top; width: 32%; padding-left: 10px;">
        <div class="notes-box">
          <div style="font-weight: bold; border-bottom: 1px solid #ccc; padding-bottom: 4px; margin-bottom: 6px;">CATATAN PROSEDUR & ALAT:</div>
          <div style="white-space: pre-wrap; font-family: monospace; font-size: 10px; line-height: 1.4;">${notesText}</div>
        </div>
      </td>
    </tr>
  </table>

  <!-- Footer Signature -->
  <table class="footer-table">
    <tr>
      <td style="width: 50%;"></td>
      <td style="width: 50%; text-align: center;">
        <div>Attending Physician : <strong>${dokter}</strong></div>
        <div style="height: 60px; margin: 10px 0;">
          <!-- Signature area -->
        </div>
        <div>Signature : _______________________</div>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

