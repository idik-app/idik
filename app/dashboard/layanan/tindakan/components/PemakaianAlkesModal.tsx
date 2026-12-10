"use client";

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import useSWR from "swr";
import { createPortal } from "react-dom";
import dynamic from "next/dynamic";
import Link from "next/link";
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import { toast } from "sonner";
import {
  Building2,
  ClipboardList,
  PackageOpen,
  PackagePlus,
  PackageSearch,
  Plus,
  PlusCircle,
  ScanLine,
  Search,
  SquarePen,
  Trash2,
  X,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { motion, useDragControls } from "framer-motion";
import { parseGS1Barcode } from "@/lib/utils/gs1Parser";

import {
  BarangVariantCombobox,
  rowMatchesBarangQuery,
  createBarangVariantIndex,
  useBarangVariantIndex,
  resolvePickRowFromIndexedOptions,
  resolvePickRowFromBarangInput,
  type MasterBarangPickRow,
  type BarangVariantIndex,
} from "@/components/ui/barang-variant-combobox";
import {
  DoctorCombobox,
  canonicalDoctorDisplayValue,
  formatDoctorLabel,
  resolveDoctorFromLooseInput,
  type DoctorOption,
} from "@/components/ui/doctor-combobox";
import {
  PasienCombobox,
  formatPasienLabel,
  type PasienOption,
} from "@/components/ui/pasien-combobox";
import {
  PerawatCombobox,
  formatPerawatLabel,
} from "@/components/ui/perawat-combobox";
import {
  RuanganCombobox,
  type RuanganOption,
} from "@/components/ui/ruangan-combobox";
import { PrintIcon } from "@/components/icons/PrintIcon";
import { useAppDialog } from "@/contexts/AppDialogContext";
import {
  komponenKatalogEntriesNotInMaster,
  mergeKomponenKatalogLists,
  normalizeTemplateInputBarang,
  type KomponenKatalogBaris,
  type TemplateInputBarangPayload,
} from "@/lib/pemakaian/templateInputBarang";
import {
  DISTRIBUTOR_PRODUK_KATEGORI,
  kategoriAlkesFromVariantPickRow,
  normalizeKategoriAlkesLine,
} from "@/lib/distributorCatalog";
import {
  useMasterDoctors,
  useMasterRuangan,
  useMasterVariants,
  useTindakanDetail,
  useMasterPerawat,
  usePasienDetail,
} from "@/app/hooks/useMasterData";
import { formatKelasPerawatanDisplay } from "@/app/dashboard/pasien/utils/formatKelasPerawatan";
import { isPlaceholderTindakanLabel } from "@/app/dashboard/layanan/tindakan/utils/tindakanHelpers";
import { runDeduped } from "@/lib/api/runDeduped";
import { UI_LAYERS } from "@/lib/ui/layers";
import {
  RincianBarangTemplateTabs,
  type RincianBarangTab,
} from "@/app/dashboard/pemakaian/components/RincianBarangTemplateTabs";
import {
  TEMPLATE_KOMPONEN,
  TEMPLATE_OBAT_ALKES,
} from "@/app/dashboard/pemakaian/data/templateInputBarangRows";

const DatetimeLocalPicker = dynamic(
  () =>
    import("@/components/ui/datetime-local-picker").then(
      (m) => m.DatetimeLocalPicker,
    ),
  { ssr: false },
);

const ScanBarcodeQRDialog = dynamic(
  () => import("@/app/dashboard/pemakaian/components/ScanBarcodeQRDialog"),
  { ssr: false },
);

type PemakaianLine = {
  lineId: string;
  barang: string;
  /** STENT | BALLON | WIRE | GUIDING | KATETER | OBAT (mapping distributor). */
  kategori?: string;
  /** KONSOLIDASI | NON KONSOLIDASI */
  status?: string;
  distributor?: string;
  qtyRencana: number;
  qtyDipakai: number;
  tipe: "N" | "R" | "B";
  lot?: string;
  ukuran?: string;
  ed?: string;
  harga?: number;
  isKonsolidasi?: boolean;
  keterangan?: string;
};

import { sendWhatsAppMessage } from "@/components/global/ExportShare/senders/whatsappSender";

function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** Baris kategori OBAT: tidak wajib keterangan NON KONSOLIDASI / LOT / ukuran / ED seperti alat. */
function isPemakaianLineObatKategori(line: PemakaianLine): boolean {
  return normalizeKategoriAlkesLine(line.kategori) === "OBAT";
}

const DEFAULT_DRAWER_DEPO = "Depo Cathlab / Depo Farmasi";

const idrLineFormatter = new Intl.NumberFormat("id-ID", {
  style: "currency",
  currency: "IDR",
  maximumFractionDigits: 0,
});

function formatHargaCell(harga: number | undefined): string {
  if (harga == null || Number.isNaN(harga)) return "—";
  return idrLineFormatter.format(harga);
}

function toDatetimeLocalValue(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function hargaFromPickRow(
  v: MasterBarangPickRow,
  options: MasterBarangPickRow[],
): number | undefined {
  if (v.harga_jual != null && Number.isFinite(Number(v.harga_jual))) {
    return Number(v.harga_jual);
  }
  const mid = v.master_barang_id;
  for (const r of options) {
    if (r.master_barang_id !== mid) continue;
    if (r.harga_jual != null && Number.isFinite(Number(r.harga_jual))) {
      return Number(r.harga_jual);
    }
  }
  return undefined;
}

function narrowByLineFields(
  candidates: MasterBarangPickRow[],
  line: Pick<PemakaianLine, "distributor" | "lot" | "ukuran" | "ed">,
): MasterBarangPickRow[] {
  if (candidates.length <= 1) return candidates;
  const L = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();
  let filtered = candidates;
  const lot = L(line.lot);
  const uk = L(line.ukuran);
  const ed = L(line.ed);
  const dist = L(line.distributor);
  if (lot) {
    const f = filtered.filter((v) => L(v.lot) === lot);
    if (f.length) filtered = f;
  }
  if (uk) {
    const f = filtered.filter((v) => L(v.ukuran) === uk);
    if (f.length) filtered = f;
  }
  if (ed) {
    const f = filtered.filter((v) => L(v.ed) === ed);
    if (f.length) filtered = f;
  }
  if (dist) {
    const f = filtered.filter((v) => L(v.distributor_nama) === dist);
    if (f.length) filtered = f;
  }
  return filtered.length ? filtered : candidates;
}

function resolveHargaFromBarangInput(
  label: string,
  options: MasterBarangPickRow[],
  line?: Pick<PemakaianLine, "distributor" | "lot" | "ukuran" | "ed">,
  index?: BarangVariantIndex,
): number | undefined {
  const q = label.trim().toLowerCase();
  if (!q) return undefined;

  const row = index
    ? resolvePickRowFromIndexedOptions(q, index, options, line)
    : resolvePickRowFromBarangInput(q, options, line);

  if (row) return hargaFromPickRow(row, options);
  return undefined;
}

function resolveDistributorFromBarangInput(
  label: string,
  options: MasterBarangPickRow[],
  line?: Pick<PemakaianLine, "distributor" | "lot" | "ukuran" | "ed">,
  index?: BarangVariantIndex,
): string | undefined {
  const q = label.trim().toLowerCase();
  if (!q) return undefined;

  const row = index
    ? resolvePickRowFromIndexedOptions(q, index, options, line)
    : resolvePickRowFromBarangInput(q, options, line);

  if (row?.distributor_nama?.trim()) return row.distributor_nama.trim();
  return undefined;
}

/** Nama barang unik dari `items` order pemakaian (urutan ≈ terbaru dulu, sesuai API). */
function extractDistinctBarangNamaFromPemakaianOrders(
  orders: Array<Record<string, unknown>> | undefined | null,
): string[] {
  if (!Array.isArray(orders) || orders.length === 0) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const ord of orders) {
    const raw = ord?.items;
    if (!Array.isArray(raw)) continue;
    for (const it of raw) {
      if (!it || typeof it !== "object") continue;
      const o = it as Record<string, unknown>;
      const barang =
        typeof o.barang === "string"
          ? o.barang.trim()
          : String(o.barang ?? "").trim();
      if (!barang) continue;
      const key = barang.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(barang);
    }
  }
  return out;
}

/** Baris sintetis agar nama dari order lama muncul di combobox (bukan di master). */
function pemakaianHistoryPickRow(
  nama: string,
  seq: number,
): MasterBarangPickRow {
  const safe = nama.trim().slice(0, 400);
  const slug = safe
    .toLowerCase()
    .replace(/[^a-z0-9]+/gi, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80);
  return {
    pickId: `riwayat-pemakaian-${seq}-${slug || "x"}`,
    master_barang_id: "__riwayat_pemakaian__",
    distributor_barang_id: null,
    kode: "",
    nama: safe,
    jenis: "Riwayat pemakaian",
    kategori: null,
    barcode: null,
    satuan: null,
    distributor_id: null,
    distributor_nama: null,
    lot: null,
    ukuran: null,
    ed: null,
    harga_jual: null,
    is_konsolidasi: null,
  };
}

/** Baris sintetis dari tab Komponen cathlab (katalog) untuk saran ketik manual di struk. */
function pemakaianKatalogPickRow(
  r: KomponenKatalogBaris,
  seq: number,
): MasterBarangPickRow {
  const safe = r.namaBarang.trim().slice(0, 400);
  const slug = safe
    .toLowerCase()
    .replace(/[^a-z0-9]+/gi, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80);
  const kat = r.kategori?.trim() || null;
  return {
    pickId: `komponen-katalog-${r.id}-${seq}`,
    master_barang_id: "__komponen_katalog__",
    distributor_barang_id: null,
    kode: "",
    nama: safe,
    jenis: kat ? `Komponen cathlab · ${kat}` : "Komponen cathlab",
    kategori: kat,
    barcode: null,
    satuan: null,
    distributor_id: r.distributorId,
    distributor_nama: r.distributorNama?.trim() || null,
    lot: null,
    ukuran: null,
    ed: null,
    harga_jual: null,
    is_konsolidasi: null,
  };
}

function newDrawerLineId() {
  const sessionPrefix = Math.random().toString(36).slice(2, 6);
  return `line-${sessionPrefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function orderTanggalToDatetimeLocal(tanggal: string): string {
  const t = tanggal.trim();
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");

  if (!t) return toDatetimeLocalValue(now);

  const m = t.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})/);
  if (m) return `${m[1]}T${m[2]}:${m[3]}`;

  const dOnly = t.match(/^(\d{4}-\d{2}-\d{2})/);
  if (dOnly) {
    // Jika hanya tanggal, gunakan jam + menit dari waktu lokal sekarang
    return `${dOnly[1]}T${pad(now.getHours())}:${pad(now.getMinutes())}`;
  }

  try {
    const dt = new Date(t.replace(" ", "T"));
    if (!Number.isNaN(dt.getTime())) {
      // Jika Date object hasil parse tidak punya info jam (00:00),
      // pertimbangkan tetap gunakan jam sekarang jika itu preferensi user.
      // Namun untuk robustnes, kita ikuti logic match di atas dulu.
      return toDatetimeLocalValue(dt);
    }
  } catch {
    /* ignore */
  }
  return toDatetimeLocalValue(now);
}

function linesFromOrderItemsJson(raw: unknown): PemakaianLine[] {
  const out: PemakaianLine[] = [];
  if (!Array.isArray(raw)) return out;
  const usedIds = new Set<string>();

  for (const it of raw) {
    if (!it || typeof it !== "object") continue;
    const o = it as Record<string, unknown>;
    let lineId =
      typeof o.lineId === "string" && o.lineId.trim()
        ? o.lineId.trim()
        : newDrawerLineId();

    // Pastikan ID unik dalam array state local (hindari konflik key React)
    if (usedIds.has(lineId)) {
      lineId = `${lineId}-dup-${Math.random().toString(36).slice(2, 6)}`;
    }
    usedIds.add(lineId);

    const barang =
      typeof o.barang === "string" ? o.barang : String(o.barang ?? "");
    if (!barang.trim()) continue;
    const hargaParsed = (() => {
      const h = o.harga;
      if (typeof h === "number" && Number.isFinite(h)) return h;
      if (typeof h === "string" && h.trim()) {
        const n = Number(h);
        return Number.isFinite(n) ? n : undefined;
      }
      return undefined;
    })();
    const kategoriRaw =
      typeof o.kategori === "string"
        ? o.kategori
        : o.kategori != null
          ? String(o.kategori)
          : undefined;
    const kategori = normalizeKategoriAlkesLine(kategoriRaw) || kategoriRaw;
    const distNameRaw = String(o.distributor || (o as any).distributor_nama || "").toLowerCase();
    const isRevassDist = distNameRaw.includes("revass");
    const isKonsolidasi =
      isRevassDist || o.isKonsolidasi === true || (o as any).is_konsolidasi === true;
    const status =
      isRevassDist
        ? "KONSOLIDASI"
        : o.status === "KONSOLIDASI" || o.status === "NON KONSOLIDASI"
          ? o.status
          : o.isKonsolidasi === true
            ? "KONSOLIDASI"
            : o.isKonsolidasi === false
              ? "NON KONSOLIDASI"
              : undefined;
    const lot =
      typeof o.lot === "string" && o.lot.trim() !== ""
        ? o.lot.trim()
        : o.lot != null && String(o.lot).trim() !== ""
          ? String(o.lot).trim()
          : typeof o.batch === "string" && o.batch.trim() !== ""
            ? o.batch.trim()
            : undefined;
    let ukuran =
      typeof o.ukuran === "string" && o.ukuran.trim() !== ""
        ? o.ukuran.trim()
        : o.ukuran != null && String(o.ukuran).trim() !== ""
          ? String(o.ukuran).trim()
          : undefined;

    if (ukuran && /(\d+(?:\.\d+)?)\s*[xX]\s*(\d+)/.test(ukuran)) {
      ukuran = ukuran.replace(/(\d+(?:\.\d+)?)\s*[xX]\s*(\d+)/, "$1 x $2");
    }

    const ed =
      typeof o.ed === "string" && o.ed.trim() !== ""
        ? o.ed.trim()
        : o.ed != null && String(o.ed).trim() !== ""
          ? String(o.ed).trim()
          : typeof o.expired === "string" && o.expired.trim() !== ""
            ? o.expired.trim()
            : undefined;

    let keterangan =
      typeof o.keterangan === "string" && o.keterangan.trim() !== ""
        ? o.keterangan.trim()
        : o.keterangan != null && String(o.keterangan).trim() !== ""
          ? String(o.keterangan).trim()
          : typeof (o as any).reason === "string" &&
              (o as any).reason.trim() !== ""
            ? (o as any).reason.trim()
            : undefined;

    if (!keterangan && status === "KONSOLIDASI") {
      keterangan = "Permintaan User";
    }

    out.push({
      lineId,
      barang,
      ...(kategori ? { kategori } : {}),
      status,
      distributor:
        typeof o.distributor === "string" ? o.distributor : undefined,
      qtyRencana:
        typeof o.qtyRencana === "number"
          ? o.qtyRencana
          : Number(o.qtyRencana) || 0,
      qtyDipakai:
        typeof o.qtyDipakai === "number"
          ? o.qtyDipakai
          : Number(o.qtyDipakai) || 0,
      tipe:
        o.tipe === "R" || o.tipe === "REUSE"
          ? "R"
          : o.tipe === "B" || o.tipe === "BROKEN" || o.tipe === "RUSAK"
            ? "B"
            : "N",
      lot,
      ukuran,
      ed,
      isKonsolidasi,
      keterangan,
      ...(hargaParsed !== undefined ? { harga: hargaParsed } : {}),
    });
  }
  return out;
}

function cleanFormText(s: string): string {
  return s
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\u00A0/g, " ")
    .trim();
}

/** Placeholder UI tabel tindakan ("Belum diisi", "—", kosong) → field form kosong. */
function normalizeTindakanScalarField(s: string): string {
  const t = cleanFormText(s);
  return isPlaceholderTindakanLabel(t) ? "" : t;
}

function lineDistributorFilled(line: PemakaianLine): boolean {
  return cleanFormText(String(line.distributor ?? "")).length > 0;
}

/** Select KONSOLIDASI / NON: hanya jika ada distributor dan bukan kategori OBAT. */
function lineShowsKonsolidasiStatusSelect(line: PemakaianLine): boolean {
  if (isPemakaianLineObatKategori(line)) return false;
  return lineDistributorFilled(line);
}

/** Hanya STENT & BALLON wajib isi Batch/LOT, Ukuran, ED sebelum simpan. */
function lineRequiresFullLotUkuranEd(line: PemakaianLine): boolean {
  const k = normalizeKategoriAlkesLine(line.kategori);
  return k === "STENT" || k === "BALLON";
}

/** Kunci nama (lower) untuk tab Komponen cathlab — kelengkapan struk mengikuti RincianBarangTemplateTabs / KomponenKatalogPanel. */
function komponenKatalogNamaKeySetFromRows(
  rows: KomponenKatalogBaris[],
): Set<string> {
  const s = new Set<string>();
  for (const r of rows) {
    const k = cleanFormText(r.namaBarang).toLowerCase();
    if (k) s.add(k);
  }
  return s;
}

function drawerLineMatchesKomponenKatalogNama(
  line: PemakaianLine,
  katalogNamaKeys: Set<string>,
): boolean {
  const k = cleanFormText(line.barang).toLowerCase();
  return k.length > 0 && katalogNamaKeys.has(k);
}

function buildWhatsAppReport(
  pasien: string,
  dokter: string,
  items: PemakaianLine[],
): string {
  const nItems = items
    .filter((it) => it.tipe === "N")
    .map((it) => it.barang.toUpperCase());
  const rItems = items
    .filter((it) => it.tipe === "R")
    .map((it) => it.barang.toUpperCase());
  const bItems = items
    .filter((it) => it.tipe === "B")
    .map((it) => it.barang.toUpperCase());

  let msg = `*LAPORAN PEMAKAIAN ALKES CATHLAB*\n`;
  msg += `--------------------------------\n`;
  msg += `*Pasien:* ${pasien}\n`;
  msg += `*Dokter:* ${dokter}\n\n`;

  if (nItems.length > 0) {
    msg += `*BARU (NEW):*\n`;
    nItems.forEach((it) => (msg += `• ${it}\n`));
    msg += `\n`;
  }
  if (rItems.length > 0) {
    msg += `*REUSE:*\n`;
    rItems.forEach((it) => (msg += `• ${it}\n`));
    msg += `\n`;
  }
  if (bItems.length > 0) {
    msg += `*BROKEN/RUSAK:*\n`;
    bItems.forEach((it) => (msg += `• ${it}\n`));
    msg += `\n`;
  }

  msg += `_Laporan dikirim otomatis via Sistem IDIK_`;
  return msg;
}

/** Format teks ringkas pemakaian untuk field `pemakaian` di baris tindakan. */
function buildPemakaianResumeText(lines: PemakaianLine[]): string {
  if (lines.length === 0) return "";

  const groups = lines.reduce(
    (acc, l) => {
      const key = l.tipe;
      if (!acc[key]) acc[key] = [];
      acc[key].push(l);
      return acc;
    },
    {} as Record<string, PemakaianLine[]>,
  );

  const sections: string[] = [];

  const formatSection = (title: string, items: PemakaianLine[]) => {
    if (items.length === 0) return "";
    const list = items
      .map((l) => {
        let s = `• ${l.barang.toUpperCase()}`;
        if (l.qtyDipakai > 1) s += ` (${l.qtyDipakai}x)`;
        if (l.keterangan?.trim()) s += ` - ${l.keterangan.trim()}`;
        return s;
      })
      .join("\n");
    return `[${title}]\n${list}`;
  };

  if (groups["N"]?.length)
    sections.push(formatSection("BARU/NEW", groups["N"]));
  if (groups["R"]?.length) sections.push(formatSection("REUSE", groups["R"]));
  if (groups["B"]?.length)
    sections.push(formatSection("BROKEN/RUSAK", groups["B"]));

  return sections.join("\n\n");
}

function LabeledField({
  label,
  children,
  errorMessage,
}: {
  label: string;
  children: React.ReactNode;
  /** Pesan validasi ringkas di bawah field (mis. wajib isi). */
  errorMessage?: string;
}) {
  return (
    <label className="flex flex-col gap-1 text-[11px] text-white/85">
      <span className="font-semibold text-white/90">{label}</span>
      {children}
      {errorMessage ? (
        <span
          className="text-[10px] font-medium text-amber-200 dark:text-amber-200"
          role="alert"
        >
          {errorMessage}
        </span>
      ) : null}
    </label>
  );
}

export type PemakaianAlkesModalProps = {
  open: boolean;
  onClose: () => void;
  pasienOptions: PasienOption[];
  doctorOptions: DoctorOption[];
  pasienLoading: boolean;
  doctorLoading: boolean;
  initialPasienLabel: string;
  initialDokter: string;
  initialAsisten?: string;
  initialRuangan: string;
  initialTindakan?: string;
  initialKelasPembiayaan?: string;
  initialDiagnosa?: string;
  initialPasienId?: string | null;
  initialNoRm?: string | null;
  tindakanId?: string | null;
  /** Order terkait (dari `tindakan_id` atau fallback pasien+tanggal di tabel Tindakan). */
  initialPemakaianOrderId?: string | null;
  /** Dipanggil setelah POST/PATCH/DELETE order berhasil (untuk refresh indeks di tabel Tindakan). */
  onSaved?: (
    info?:
      | {
          tindakanId: string;
          orderId: string;
          dokter?: string;
          ruangan?: string;
        }
      | { tindakanId: string; orderCleared: true },
  ) => void;
};

const KETERANGAN_OPTIONS = [
  "Tidak ada ukuran yang lain",
  "Kasus sulit",
  "Permintaan User",
];

export default function PemakaianAlkesModal({
  open,
  onClose,
  pasienOptions,
  doctorOptions,
  pasienLoading,
  doctorLoading,
  initialPasienLabel,
  initialDokter,
  initialAsisten,
  initialRuangan,
  initialTindakan,
  initialKelasPembiayaan,
  initialDiagnosa,
  initialPasienId,
  initialNoRm,
  tindakanId,
  initialPemakaianOrderId,
  onSaved,
}: PemakaianAlkesModalProps) {
  const { alert: appAlert, confirm: appConfirm } = useAppDialog();
  const dragControls = useDragControls();

  // SWR hooks for master data
  const { ruangan: ruanganList, isLoading: ruanganListLoading } =
    useMasterRuangan();
  const { items: barangVariantList, isLoading: barangVariantLoading } =
    useMasterVariants();
  const { perawat: perawatList, isLoading: perawatListLoading } =
    useMasterPerawat();

  const { tindakan: tindakanDetail } = useTindakanDetail(open ? tindakanId : null);

  const parsedPasienFromLabel = useMemo(() => {
    const raw = String(initialPasienLabel ?? "").trim();
    if (!raw) return { nama: null as string | null, rm: null as string | null };
    const m = raw.match(/^(.*?)\s*\(([^()]+)\)\s*$/);
    if (m) {
      return {
        nama: m[1].trim() || null,
        rm: m[2].trim() || null,
      };
    }
    return { nama: raw, rm: null as string | null };
  }, [initialPasienLabel]);

  const { pasien: pasienMaster } = usePasienDetail(
    open ? (tindakanDetail?.pasien_id || initialPasienId || null) : null,
    open ? (tindakanDetail?.no_rm || initialNoRm || parsedPasienFromLabel.rm || null) : null,
    open ? (tindakanDetail?.nama_pasien || tindakanDetail?.nama || parsedPasienFromLabel.nama || null) : null,
  );

  const tindakanLabel = useMemo(() => {
    const fromDetail = String(tindakanDetail?.tindakan ?? "").trim();
    if (fromDetail && !isPlaceholderTindakanLabel(fromDetail)) return fromDetail;
    const fromInitial = String(initialTindakan ?? "").trim();
    if (fromInitial && !isPlaceholderTindakanLabel(fromInitial)) return fromInitial;
    return "";
  }, [tindakanDetail?.tindakan, initialTindakan]);

  const kelasPembiayaan = useMemo(() => {
    const kp = String(tindakanDetail?.kelas_pembiayaan ?? "").trim();
    if (kp) return kp;

    const pem = String(tindakanDetail?.pembiayaan ?? "").trim();
    if (pem) return pem;

    const fromInitial = String(initialKelasPembiayaan ?? "").trim();
    if (fromInitial) return fromInitial;

    if (!pasienMaster) return "";
    const jp = pasienMaster.jenisPembiayaan?.trim() || "";
    const kelasShort = formatKelasPerawatanDisplay(pasienMaster.kelasPerawatan);
    const hasKelas = kelasShort !== "—" && kelasShort !== "";
    if (jp && hasKelas) return `${jp}-${kelasShort}`;
    if (jp) return jp;
    if (hasKelas) return kelasShort;
    return "";
  }, [tindakanDetail, initialKelasPembiayaan, pasienMaster]);

  const diagnosa = useMemo(() => {
    if (tindakanDetail?.diagnosa?.trim()) {
      return tindakanDetail.diagnosa.trim();
    }
    if (initialDiagnosa?.trim()) {
      return initialDiagnosa.trim();
    }
    if (pasienMaster?.diagnosa?.trim()) {
      return pasienMaster.diagnosa.trim();
    }
    return "";
  }, [tindakanDetail, initialDiagnosa, pasienMaster]);

  /** Order pemakaian terbaru (global): dipakai untuk saran nama barang yang pernah dipakai. */
  const { data: pemakaianOrdersHistoryJson } = useSWR<{
    ok?: boolean;
    orders?: Array<Record<string, unknown>>;
  }>(
    open ? "/api/pemakaian-orders?limit=800" : null,
    async (url: string) => {
      const res = await fetch(url, {
        credentials: "include",
        cache: "no-store",
      });
      return (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        orders?: Array<Record<string, unknown>>;
      };
    },
    { revalidateOnFocus: false, dedupingInterval: 120_000 },
  );

  const doctorOptionsRef = useRef(doctorOptions);
  doctorOptionsRef.current = doctorOptions;

  const [drawerPasien, setDrawerPasien] = useState("");
  const [drawerDokter, setDrawerDokter] = useState("");
  const [drawerRuangan, setDrawerRuangan] = useState("");
  const [drawerDateTime, setDrawerDateTime] = useState("");
  const [drawerLines, setDrawerLines] = useState<PemakaianLine[]>([]);
  const [drawerSaving, setDrawerSaving] = useState(false);
  const [drawerFocusLineId, setDrawerFocusLineId] = useState<string | null>(
    null,
  );
  /** Highlight field wajib setelah submit gagal (header). */
  const [dokterFieldInvalid, setDokterFieldInvalid] = useState(false);
  const [ruanganFieldInvalid, setRuanganFieldInvalid] = useState(false);
  const [existingOrderId, setExistingOrderId] = useState<string | null>(null);
  const [editingTemplateInputBarang, setEditingTemplateInputBarang] =
    useState<TemplateInputBarangPayload>(() =>
      normalizeTemplateInputBarang(undefined),
    );
  const [rincianBarangTab, setRincianBarangTab] =
    useState<RincianBarangTab>("struk");

  const distributorDatalistId = useId();

  const { data: farmasiKatalogRes } = useSWR(
    open ? "/api/farmasi/komponen-katalog" : null,
    async (url: string) => {
      const res = await fetch(url, {
        credentials: "include",
        cache: "no-store",
      });
      const j = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        rows?: unknown;
      };
      if (!res.ok || !j?.ok) return null;
      return j;
    },
    { revalidateOnFocus: true, dedupingInterval: 30_000 },
  );

  const globalKomponenKatalogRows = useMemo(
    () =>
      normalizeTemplateInputBarang({
        komponenKatalog: farmasiKatalogRes?.rows,
      }).komponenKatalog ?? [],
    [farmasiKatalogRes],
  );

  /** Katalog global (Master Barang Farmasi) + sisa di template order lama + master + riwayat order. */
  const katalogTemplateForPicker = useMemo(
    () => ({
      komponenKatalog: mergeKomponenKatalogLists(
        globalKomponenKatalogRows,
        editingTemplateInputBarang.komponenKatalog,
      ),
    }),
    [globalKomponenKatalogRows, editingTemplateInputBarang.komponenKatalog],
  );

  /** Nama barang di merge katalog: baris struk yang sama tidak wajib LOT/Ukuran/ED seperti varian master. */
  const komponenKatalogNamaKeySet = useMemo(
    () =>
      komponenKatalogNamaKeySetFromRows(
        katalogTemplateForPicker.komponenKatalog ?? [],
      ),
    [katalogTemplateForPicker],
  );

  /** Katalog master + komponen cathlab (katalog global) + nama dari order lama. */
  const barangComboboxOptions = useMemo((): MasterBarangPickRow[] => {
    const master = barangVariantList as MasterBarangPickRow[];
    const L = (s: string) => s.trim().toLowerCase();
    const masterNamaKeys = new Set<string>();
    for (const v of master) {
      const k = L(v.nama ?? "");
      if (k) masterNamaKeys.add(k);
    }
    const fromKatalog = komponenKatalogEntriesNotInMaster(
      katalogTemplateForPicker,
      masterNamaKeys,
    ).map((r, i) => pemakaianKatalogPickRow(r, i));
    const orders = pemakaianOrdersHistoryJson?.orders;
    const arr = Array.isArray(orders) ? orders : [];
    const historyNames = extractDistinctBarangNamaFromPemakaianOrders(arr);
    const extra: MasterBarangPickRow[] = [];
    let seq = 0;
    for (const nama of historyNames) {
      const key = L(nama);
      if (!key || masterNamaKeys.has(key)) continue;
      masterNamaKeys.add(key);
      extra.push(pemakaianHistoryPickRow(nama, seq++));
    }
    return [...master, ...fromKatalog, ...extra];
  }, [barangVariantList, pemakaianOrdersHistoryJson, katalogTemplateForPicker]);

  const [pemakaianModalDistOptions, setPemakaianModalDistOptions] = useState<
    { id: string | null; nama_pt: string }[]
  >([]);
  const [pemakaianModalDistLoading, setPemakaianModalDistLoading] =
    useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setPemakaianModalDistLoading(true);
      let rows: { id: string | null; nama_pt: string }[] = [];
      try {
        const res = await fetch("/api/distributor/distributors", {
          credentials: "include",
        });
        const j = await res.json().catch(() => ({}));
        if (j?.ok && Array.isArray(j.data)) {
          rows = j.data.map((d: { id: string; nama_pt: string }) => ({
            id: d.id,
            nama_pt: String(d.nama_pt ?? "").trim(),
          }));
        }
      } catch {
        /* fallback varian */
      }
      if (cancelled) return;
      if (rows.length === 0) {
        const m = new Map<string, { id: string | null; nama_pt: string }>();
        for (const v of barangVariantList as MasterBarangPickRow[]) {
          const id = v.distributor_id?.trim() || null;
          const nama = v.distributor_nama?.trim() || "";
          if (id && nama) m.set(id, { id, nama_pt: nama });
          else if (nama) {
            m.set(`n:${nama.toLowerCase()}`, { id: null, nama_pt: nama });
          }
        }
        rows = Array.from(m.values());
      }
      setPemakaianModalDistOptions(rows);
      setPemakaianModalDistLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [barangVariantList]);

  const barangComboboxIndex = useBarangVariantIndex(barangComboboxOptions);

  /** Nama PT unik dari mapping master ↔ distributor (saran autocomplete kolom Distributor). */
  const distributorNameSuggestions = useMemo(() => {
    const set = new Set<string>();
    for (const v of barangVariantList) {
      const d = v.distributor_nama?.trim();
      if (d) set.add(d);
    }
    return Array.from(set).sort((a, b) =>
      a.localeCompare(b, "id", { sensitivity: "base" }),
    );
  }, [barangVariantList]);

  const [barangPickerOpen, setBarangPickerOpen] = useState(false);
  const [barangPickerQuery, setBarangPickerQuery] = useState("");
  const [barangScanOpen, setBarangScanOpen] = useState(false);
  const [tambahProdukOpen, setTambahProdukOpen] = useState(false);
  const [tambahProdukDraft, setTambahProdukDraft] = useState("");

  const [masterBarangOpen, setMasterBarangOpen] = useState(false);

  const resetFormFromProps = useCallback(() => {
    const firstId = newDrawerLineId();
    setDrawerPasien(initialPasienLabel.trim());
    setDrawerDokter(normalizeTindakanScalarField(initialDokter));
    setDrawerRuangan(normalizeTindakanScalarField(initialRuangan));
    setDrawerDateTime(toDatetimeLocalValue(new Date()));
    setDrawerLines([
      {
        lineId: firstId,
        barang: "",
        distributor: "",
        qtyRencana: 1,
        qtyDipakai: 1,
        tipe: "N",
      },
    ]);
    setDrawerFocusLineId(firstId);
    setDrawerSaving(false);
    setBarangPickerOpen(false);
    setBarangPickerQuery("");
    setBarangScanOpen(false);
    setTambahProdukOpen(false);
    setTambahProdukDraft("");
    setExistingOrderId(null);
    setEditingTemplateInputBarang(normalizeTemplateInputBarang(undefined));
    setRincianBarangTab("struk");
    setDokterFieldInvalid(false);
    setRuanganFieldInvalid(false);
  }, [initialPasienLabel, initialDokter, initialAsisten, initialRuangan]);

  const bootstrapSeqRef = useRef(0);

  /** Jika master dokter termuat setelah form terisi (panggilan/singkat → nama lengkap). */
  useEffect(() => {
    if (!open || doctorOptions.length === 0) return;
    setDrawerDokter((prev) => {
      const t = prev.trim();
      if (!t) return prev;
      const next = canonicalDoctorDisplayValue(doctorOptions, t);
      return next !== t ? next : prev;
    });
  }, [open, doctorOptions]);

  useEffect(() => {
    if (!open) {
      setExistingOrderId(null);
      setEditingTemplateInputBarang(normalizeTemplateInputBarang(undefined));
      return;
    }

    const seq = ++bootstrapSeqRef.current;
    const tid = tindakanId?.trim() ?? "";
    const orderIdHint = initialPemakaianOrderId?.trim() ?? "";

    function hydrateFromOrderRecord(first: Record<string, unknown>) {
      const oid = typeof first.id === "string" ? first.id.trim() : "";
      if (!oid) return false;
      setDrawerPasien(String(first.pasien ?? "").trim());
      setDrawerDokter(
        canonicalDoctorDisplayValue(
          doctorOptionsRef.current,
          normalizeTindakanScalarField(String(first.dokter ?? "")),
        ),
      );
      setDrawerRuangan(
        normalizeTindakanScalarField(String(first.ruangan ?? "")),
      );
      setDrawerDateTime(
        orderTanggalToDatetimeLocal(String(first.tanggal ?? "")),
      );
      const parsed = linesFromOrderItemsJson(first.items);
      if (parsed.length > 0) {
        setDrawerLines(parsed);
      } else {
        const firstId = newDrawerLineId();
        setDrawerLines([
          {
            lineId: firstId,
            barang: "",
            distributor: "",
            qtyRencana: 1,
            qtyDipakai: 1,
            tipe: "N",
          },
        ]);
      }
      const tplNorm = normalizeTemplateInputBarang(first.template_input_barang);
      setEditingTemplateInputBarang(tplNorm);
      setRincianBarangTab("struk");
      setExistingOrderId(oid);
      setDrawerSaving(false);
      setBarangPickerOpen(false);
      setBarangPickerQuery("");
      setBarangScanOpen(false);
      return true;
    }

    function getPresetLinesForTindakan(tindakan: string): PemakaianLine[] {
      const t = tindakan.toUpperCase();
      const out: PemakaianLine[] = [];
      const createLine = (
        barang: string,
        tipe: "N" | "R" = "R",
      ): PemakaianLine => ({
        lineId: newDrawerLineId(),
        barang,
        qtyRencana: 1,
        qtyDipakai: 1,
        tipe,
        kategori: "KATETER", // Default kategori for presets
        status: "KONSOLIDASI",
        ed: "MM-YYYY", // Placeholder for user to fill
      });

      if (t.includes("EP STUDY") || t.includes("EPS")) {
        out.push(createLine("Kateter Josephson", "R"));
        out.push(createLine("Kateter Hisser", "R"));
        out.push(createLine("Kateter Duo DK", "R"));
        out.push(createLine("Kateter Quadripolar", "R"));
      } else if (t.includes("ABLASI") || t.includes("ABLATION")) {
        out.push(createLine("Kateter Josephson", "R"));
        out.push(createLine("Kateter Hisser", "R"));
        out.push(createLine("Kateter Duo DK", "R"));
        out.push(createLine("Kateter Ablasi Blazer II / Coolflex", "N")); // Biasanya baru
      }
      return out;
    }

    const enrichFromTindakanApi = async (isEditOverride?: boolean) => {
      if (!tid) return;
      try {
        const j = await runDeduped(
          `GET:/api/tindakan/${encodeURIComponent(tid)}`,
          async () => {
            const res = await fetch(
              `/api/tindakan/${encodeURIComponent(tid)}`,
              {
                credentials: "include",
                cache: "no-store",
              },
            );
            return (await res.json()) as {
              ok?: boolean;
              data?: {
                dokter?: string | null;
                ruangan?: string | null;
                tindakan?: string | null;
                tanggal?: string | null;
                pasien_id?: string | null;
                asisten?: string | null;
                sirkuler?: string | null;
                logger?: string | null;
              };
            };
          },
        );
        if (seq !== bootstrapSeqRef.current || !j?.ok || !j.data) return;
        const d = j.data;
        setDrawerDokter(
          canonicalDoctorDisplayValue(
            doctorOptionsRef.current,
            normalizeTindakanScalarField(String(d.dokter ?? "")),
          ),
        );
        setDrawerRuangan(
          normalizeTindakanScalarField(String(d.ruangan ?? "")),
        );
        const teamParts = [d.asisten, d.sirkuler, d.logger]
          .map((s) => String(s ?? "").trim())
          .filter(Boolean);
        const pid =
          typeof d.pasien_id === "string" && d.pasien_id.trim()
            ? d.pasien_id.trim()
            : null;
        if (pid && pasienOptions.length > 0) {
          const p = pasienOptions.find((x) => x.id === pid);
          if (p) {
            setDrawerPasien((prev) =>
              prev.trim() ? prev : formatPasienLabel(p),
            );
          }
        }

        if (d.tanggal) {
          setDrawerDateTime(orderTanggalToDatetimeLocal(String(d.tanggal)));
        }

        const tindakanName = String(d.tindakan ?? "").trim();
        if (tindakanName) {
          setDrawerLines((prev) => {
            const isEmpty =
              prev.length === 0 ||
              (prev.length === 1 && !prev[0].barang.trim());
            if (!isEmpty) return prev;
            const presets = getPresetLinesForTindakan(tindakanName);
            if (presets.length > 0) {
              // Jika ini record baru (isEditOverride false dan tidak ada existingOrderId), focus ke preset pertama
              if (!isEditOverride && !existingOrderId) {
                setDrawerFocusLineId(presets[0].lineId);
              }
              return presets;
            }
            return prev;
          });
        }
      } catch {
        /* ignore */
      }
    };

    void (async () => {
      if (orderIdHint) {
        try {
          const j = await runDeduped(
            `GET:/api/pemakaian-orders/${encodeURIComponent(orderIdHint)}`,
            async () => {
              const res = await fetch(
                `/api/pemakaian-orders/${encodeURIComponent(orderIdHint)}`,
                { credentials: "include", cache: "no-store" },
              );
              return (await res.json().catch(() => ({}))) as {
                ok?: boolean;
                order?: Record<string, unknown>;
              };
            },
          );
          if (seq !== bootstrapSeqRef.current) return;
          const ord =
            j?.ok && j.order && typeof j.order === "object" ? j.order : null;
          if (ord) {
            hydrateFromOrderRecord(ord);
            await enrichFromTindakanApi(true);
            return;
          }
        } catch {
          /* lanjut */
        }
      }

      if (tid) {
        try {
          const j = await runDeduped(
            `GET:/api/pemakaian-orders?tindakanId=${encodeURIComponent(tid)}`,
            async () => {
              const res = await fetch(
                `/api/pemakaian-orders?tindakanId=${encodeURIComponent(tid)}`,
                { credentials: "include", cache: "no-store" },
              );
              return (await res.json().catch(() => ({}))) as {
                ok?: boolean;
                orders?: Array<Record<string, unknown>>;
              };
            },
          );
          if (seq !== bootstrapSeqRef.current) return;
          const list = Array.isArray(j?.orders) ? j.orders : [];
          const first = list[0];
          if (first && typeof first === "object") {
            hydrateFromOrderRecord(first as Record<string, unknown>);
            await enrichFromTindakanApi(true);
            return;
          }
        } catch {
          /* lanjut mode baru */
        }
      }

      if (seq !== bootstrapSeqRef.current) return;
      resetFormFromProps();
      await enrichFromTindakanApi(false);
    })();
  }, [
    open,
    tindakanId,
    initialPemakaianOrderId,
    initialPasienLabel,
    initialDokter,
    initialAsisten,
    initialRuangan,
    resetFormFromProps,
  ]);

  /** Isi label pasien dari `pasien_id` kasus setelah master pasien siap (mode baru tanpa order). */
  useEffect(() => {
    if (!open || !tindakanId?.trim() || existingOrderId) return;
    if (pasienOptions.length === 0) return;
    const tid = tindakanId.trim();
    let cancelled = false;
    void (async () => {
      try {
        const j = await runDeduped(
          `GET:/api/tindakan/${encodeURIComponent(tid)}`,
          async () => {
            const res = await fetch(
              `/api/tindakan/${encodeURIComponent(tid)}`,
              {
                credentials: "include",
                cache: "no-store",
              },
            );
            return (await res.json()) as {
              ok?: boolean;
              data?: { pasien_id?: string | null };
            };
          },
        );
        if (cancelled || !j?.ok || !j.data) return;
        const pid =
          typeof j.data.pasien_id === "string" && j.data.pasien_id.trim()
            ? j.data.pasien_id.trim()
            : null;
        if (!pid) return;
        const p = pasienOptions.find((x) => x.id === pid);
        if (p) {
          setDrawerPasien((prev) =>
            prev.trim() ? prev : formatPasienLabel(p),
          );
        }
      } catch {
        /* ignore */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, tindakanId, existingOrderId, pasienOptions]);

  /** Satu gelombang paralel: ruangan + katalog variant (hindari dua effect terpisah mengantre). */
  // SWR handles this now

  const clearDrawerFocusLine = useCallback(() => {
    setDrawerFocusLineId(null);
  }, []);

  const releaseDrawerFocusLine = useCallback((lineId: string) => {
    setDrawerFocusLineId((cur) => (cur === lineId ? null : cur));
  }, []);

  function patchDrawerLine(lineId: string, patch: Partial<PemakaianLine>) {
    setDrawerLines((rows) =>
      rows.map((l) => {
        if (l.lineId !== lineId) return l;
        const next = { ...l, ...patch };
        if (!next.barang.trim())
          return { ...next, harga: undefined, kategori: undefined };

        // Jika patch hanya metadata kolom selain nama barang, jangan resolve ulang dari katalog
        // (hindari re-render berat dan loncat fokus saat mengedit LOT/Ukuran/ED/dll.).
        const keys = Object.keys(patch);
        const isMetadataOnly = keys.every((k) =>
          [
            "qtyRencana",
            "qtyDipakai",
            "tipe",
            "keterangan",
            "lot",
            "ukuran",
            "ed",
            "distributor",
          ].includes(k),
        );
        if (isMetadataOnly) return next;

        // Jika patch sudah menyertakan kategori atau harga, kita gunakan itu langsung
        // tanpa perlu resolve ulang dari master barang (untuk menghindari loop atau override manual)
        if (patch.harga !== undefined && patch.kategori !== undefined) {
          if (isPemakaianLineObatKategori(next)) {
            return {
              ...next,
              status: undefined,
              isKonsolidasi: undefined,
            };
          }
          return next;
        }

        // Hanya perubahan nama dari ketikan: jangan fuzzy — substring unik bisa mengisi status/LOT dan memicu baris baru (onPickVariant saat blur).
        const onlyBarangTyping = keys.length === 1 && keys[0] === "barang";
        const resolveOpts = onlyBarangTyping
          ? { allowFuzzy: false as const }
          : undefined;

        const row = barangComboboxIndex
          ? resolvePickRowFromIndexedOptions(
              next.barang.trim().toLowerCase(),
              barangComboboxIndex,
              barangComboboxOptions,
              next,
              resolveOpts,
            )
          : resolvePickRowFromBarangInput(
              next.barang.trim().toLowerCase(),
              barangComboboxOptions,
              next,
              resolveOpts,
            );

        const resolvedH = row
          ? hargaFromPickRow(row, barangVariantList)
          : undefined;

        const h =
          patch.harga !== undefined
            ? patch.harga
            : resolvedH !== undefined
              ? resolvedH
              : next.harga;

        const resolvedK = row
          ? kategoriAlkesFromVariantPickRow(row)
          : undefined;

        const k =
          patch.kategori !== undefined
            ? patch.kategori
            : resolvedK ||
              (next.kategori !== "Pilih Kategori" ? next.kategori : undefined);

        const lot =
          patch.lot !== undefined
            ? patch.lot
            : next.lot
              ? next.lot
              : row
                ? row.lot?.trim()
                : next.lot;

        const ukuran =
          patch.ukuran !== undefined
            ? patch.ukuran
            : next.ukuran
              ? next.ukuran
              : row
                ? row.ukuran?.trim()
                : next.ukuran;

        const ed =
          patch.ed !== undefined
            ? patch.ed
            : next.ed
              ? next.ed
              : row
                ? row.ed?.trim()
                : next.ed;

        const distributor =
          patch.distributor !== undefined
            ? patch.distributor
            : row
              ? row.distributor_nama?.trim() || next.distributor
              : next.distributor;

        const isRevass = String(distributor || "").toLowerCase().includes("revass");

        const isKonsolidasi =
          isRevass
            ? true
            : patch.isKonsolidasi !== undefined
              ? patch.isKonsolidasi
              : row
                ? !!(row as any).is_konsolidasi
                : next.isKonsolidasi;

        let status =
          isRevass
            ? "KONSOLIDASI"
            : patch.status !== undefined
              ? patch.status
              : row
                ? row.is_konsolidasi
                  ? "KONSOLIDASI"
                  : "NON KONSOLIDASI"
                : next.status;

        let konsolidasiVal = isKonsolidasi;
        const resolvedKat = String(k ?? next.kategori ?? "").trim();
        const isObatResolved =
          normalizeKategoriAlkesLine(resolvedKat) === "OBAT";
        if (isObatResolved) {
          status = undefined;
          konsolidasiVal = undefined;
        }

        return {
          ...next,
          ...(h !== undefined ? { harga: h } : {}),
          ...(k !== undefined ? { kategori: k } : {}),
          ...(lot !== undefined ? { lot } : {}),
          ...(ukuran !== undefined ? { ukuran } : {}),
          ...(ed !== undefined ? { ed } : {}),
          ...(distributor !== undefined ? { distributor } : {}),
          ...(isObatResolved
            ? { status: undefined, isKonsolidasi: undefined }
            : {
                ...(status !== undefined ? { status } : {}),
                ...(konsolidasiVal !== undefined
                  ? { isKonsolidasi: konsolidasiVal }
                  : {}),
              }),
        };
      }),
    );
  }

  function removeDrawerLine(lineId: string) {
    setDrawerLines((rows) => {
      const next = rows.filter((l) => l.lineId !== lineId);
      return next.length > 0
        ? next
        : [
            {
              lineId: newDrawerLineId(),
              barang: "",
              distributor: "",
              qtyRencana: 1,
              qtyDipakai: 1,
              tipe: "N",
            },
          ];
    });
  }

  useEffect(() => {
    if (!open || barangComboboxOptions.length === 0) return;
    setDrawerLines((rows) => {
      let changed = false;
      const next = rows.map((line) => {
        if (!line.barang.trim()) return line;

        const row = barangComboboxIndex
          ? resolvePickRowFromIndexedOptions(
              line.barang.trim().toLowerCase(),
              barangComboboxIndex,
              barangComboboxOptions,
              line,
              { allowFuzzy: false },
            )
          : resolvePickRowFromBarangInput(
              line.barang.trim().toLowerCase(),
              barangComboboxOptions,
              line,
              { allowFuzzy: false },
            );

        const h = row ? hargaFromPickRow(row, barangVariantList) : undefined;
        const k = row ? kategoriAlkesFromVariantPickRow(row) : undefined;

        const currentHarga =
          line.harga != null && Number.isFinite(line.harga) ? line.harga : null;
        const currentKategori = String(line.kategori ?? "").trim();
        const currentDistributor = String(line.distributor ?? "").trim();
        const currentStatus = String(line.status ?? "").trim();

        const isHargaFilled = currentHarga !== null;
        const isKategoriFilled =
          currentKategori !== "" &&
          currentKategori !== "Pilih Kategori" &&
          currentKategori !== "undefined";
        const isDistributorFilled =
          currentDistributor !== "" &&
          currentDistributor !== "Distributor..." &&
          currentDistributor !== "undefined";
        const isStatusFilled =
          currentStatus !== "" &&
          currentStatus !== "Pilih Status" &&
          currentStatus !== "undefined";

        const nextHarga = isHargaFilled ? line.harga : h;
        const nextKategori = isKategoriFilled ? line.kategori : k;
        const nextDistributor = isDistributorFilled
          ? line.distributor
          : row?.distributor_nama?.trim() || line.distributor;
        const isRevass = String(nextDistributor || "").toLowerCase().includes("revass");
        const nextIsKonsolidasi =
          isRevass
            ? true
            : (line.isKonsolidasi ?? !!(row as any)?.is_konsolidasi);

        // JANGAN menimpa LOT, Ukuran, ED jika sudah ada nilainya di state (line)
        const currentLot = cleanFormText(String(line.lot ?? ""));
        const currentUkuran = cleanFormText(String(line.ukuran ?? ""));
        const currentEd = cleanFormText(String(line.ed ?? ""));

        const isLotFilled =
          currentLot !== "" && currentLot !== "—" && currentLot !== "-";
        const isUkuranFilled =
          currentUkuran !== "" &&
          currentUkuran !== "—" &&
          currentUkuran !== "-";
        const isEdFilled =
          currentEd !== "" &&
          currentEd !== "—" &&
          currentEd !== "-" &&
          currentEd !== "MM-YYYY" &&
          !currentEd.startsWith("MM-");

        const nextLot = isLotFilled
          ? line.lot
          : row?.lot?.trim() && row.lot.trim() !== "-" && row.lot.trim() !== "—"
            ? row.lot.trim()
            : line.lot;
        const nextUkuran = isUkuranFilled
          ? line.ukuran
          : row?.ukuran?.trim() &&
              row.ukuran.trim() !== "-" &&
              row.ukuran.trim() !== "—"
            ? row.ukuran.trim()
            : line.ukuran;
        const nextEd = isEdFilled
          ? line.ed
          : row?.ed?.trim() &&
              row.ed.trim() !== "-" &&
              row.ed.trim() !== "—" &&
              row.ed.trim() !== "MM-YYYY"
            ? row.ed.trim()
            : line.ed;

        let nextStatus = isRevass
          ? "KONSOLIDASI"
          : isStatusFilled
            ? line.status
            : row
              ? row.is_konsolidasi
                ? "KONSOLIDASI"
                : "NON KONSOLIDASI"
              : line.status;

        const syncKat = String(nextKategori ?? line.kategori ?? "").trim();
        let nextIsKonsolidasiSync: boolean | undefined;
        if (normalizeKategoriAlkesLine(syncKat) === "OBAT") {
          nextStatus = undefined;
          nextIsKonsolidasiSync = undefined;
        } else {
          nextIsKonsolidasiSync = nextIsKonsolidasi;
        }

        if (
          nextHarga === line.harga &&
          nextKategori === line.kategori &&
          nextStatus === line.status &&
          nextIsKonsolidasiSync === line.isKonsolidasi &&
          nextDistributor === line.distributor &&
          nextLot === line.lot &&
          nextUkuran === line.ukuran &&
          nextEd === line.ed
        )
          return line;

        changed = true;
        const obatSync = normalizeKategoriAlkesLine(syncKat) === "OBAT";
        return {
          ...line,
          ...(nextHarga !== undefined ? { harga: nextHarga } : {}),
          ...(nextKategori !== undefined ? { kategori: nextKategori } : {}),
          ...(obatSync
            ? { status: undefined, isKonsolidasi: undefined }
            : {
                ...(nextStatus !== undefined ? { status: nextStatus } : {}),
                ...(nextIsKonsolidasiSync !== undefined
                  ? { isKonsolidasi: nextIsKonsolidasiSync }
                  : {}),
              }),
          ...(nextDistributor !== undefined
            ? { distributor: nextDistributor }
            : {}),
          ...(nextLot !== undefined ? { lot: nextLot } : {}),
          ...(nextUkuran !== undefined ? { ukuran: nextUkuran } : {}),
          ...(nextEd !== undefined ? { ed: nextEd } : {}),
        };
      });
      return changed ? next : rows;
    });
  }, [open, barangComboboxOptions, barangComboboxIndex]);

  const patchTemplateObatAlkes = useCallback((id: string, value: string) => {
    setEditingTemplateInputBarang((prev) => ({
      ...prev,
      obatAlkes: { ...prev.obatAlkes, [id]: value },
    }));
  }, []);

  const patchTemplateKomponen = useCallback((id: string, value: string) => {
    setEditingTemplateInputBarang((prev) => ({
      ...prev,
      komponen: { ...prev.komponen, [id]: value },
    }));
  }, []);

  const patchKomponenKatalogRows = useCallback(
    (next: KomponenKatalogBaris[]) => {
      setEditingTemplateInputBarang((prev) => ({
        ...prev,
        komponenKatalog: next,
      }));
    },
    [],
  );

  const closeBarangPicker = useCallback(() => {
    setBarangPickerOpen(false);
    setBarangPickerQuery("");
    setBarangScanOpen(false);
  }, []);

  const openTambahProdukModal = useCallback((draft: string) => {
    setTambahProdukDraft(draft);
    // Tunda satu task agar mouseup/click tidak mengenai backdrop modal baru (z tinggi) dan langsung menutup.
    window.setTimeout(() => {
      setTambahProdukOpen(true);
    }, 0);
  }, []);

  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (drawerSaving) return;
      if (barangScanOpen) {
        e.preventDefault();
        setBarangScanOpen(false);
        return;
      }
      if (tambahProdukOpen) {
        e.preventDefault();
        setTambahProdukOpen(false);
        return;
      }
      if (barangPickerOpen) {
        e.preventDefault();
        closeBarangPicker();
        return;
      }
      e.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    open,
    drawerSaving,
    barangScanOpen,
    tambahProdukOpen,
    barangPickerOpen,
    closeBarangPicker,
    onClose,
  ]);

  function addManualEmptyRow() {
    const nextId = newDrawerLineId();
    setDrawerLines((rows) => [
      ...rows,
      {
        lineId: nextId,
        barang: "",
        distributor: "",
        qtyRencana: 1,
        qtyDipakai: 1,
        tipe: "N",
      },
    ]);
    setDrawerFocusLineId(nextId);
  }

  function addEmptyLineFromPicker() {
    addManualEmptyRow();
    closeBarangPicker();
  }

  function applyBarangPick(pick: MasterBarangPickRow) {
    const nextId = newDrawerLineId();
    const hPick = hargaFromPickRow(pick, barangVariantList);
    const kCat = kategoriAlkesFromVariantPickRow(pick);

    const isObatPick = normalizeKategoriAlkesLine(kCat || "") === "OBAT";
    const distNameRaw = String(pick.distributor_nama || "").toLowerCase();
    const isRevass = distNameRaw.includes("revass");
    const status = isRevass || (pick as any).is_konsolidasi
      ? "KONSOLIDASI"
      : "NON KONSOLIDASI";
    let rawUkuran = pick.ukuran?.trim() || undefined;
    if (rawUkuran && /(\d+(?:\.\d+)?)\s*[xX]\s*(\d+)/.test(rawUkuran)) {
      rawUkuran = rawUkuran.replace(
        /(\d+(?:\.\d+)?)\s*[xX]\s*(\d+)/,
        "$1 x $2",
      );
    }

    const line: PemakaianLine = {
      lineId: nextId,
      barang: pick.nama.trim(),
      ...(kCat ? { kategori: kCat } : {}),
      ...(!isObatPick
        ? {
            status,
            isKonsolidasi: isRevass || !!(pick as any).is_konsolidasi,
            keterangan:
              status === "KONSOLIDASI" ? "Permintaan User" : undefined,
          }
        : {}),
      distributor: pick.distributor_nama?.trim() || undefined,
      qtyRencana: 1,
      qtyDipakai: 1,
      tipe: "N",
      lot: pick.lot?.trim() || undefined,
      ukuran: rawUkuran,
      ed: pick.ed?.trim() || undefined,
      ...(hPick !== undefined ? { harga: hPick } : {}),
    };
    setDrawerLines((rows) => [...rows, line]);
    setDrawerFocusLineId(nextId);
    closeBarangPicker();
  }

  function handleBarangScanDecoded(text: string) {
    const raw = text.trim();
    if (!raw) return;
    setBarangScanOpen(false);
    const q = raw.toLowerCase();
    const byBarcode = barangComboboxOptions.find(
      (v: MasterBarangPickRow) => v.barcode?.trim().toLowerCase() === q,
    );
    if (byBarcode) {
      applyBarangPick(byBarcode);
      return;
    }
    const matches = barangComboboxOptions.filter((v: MasterBarangPickRow) =>
      rowMatchesBarangQuery(v, raw),
    );
    if (matches.length === 1) {
      applyBarangPick(matches[0]);
      return;
    }
    setBarangPickerQuery(raw);
  }

  const filteredBarangPicks = useMemo(() => {
    const raw = barangPickerQuery.trim();
    if (!raw) return barangComboboxOptions;
    return barangComboboxOptions.filter((v: MasterBarangPickRow) =>
      rowMatchesBarangQuery(v, raw),
    );
  }, [barangPickerQuery, barangComboboxOptions]);

  function handlePrint() {
    window.print();
  }

  const printOnlyUi = (
    <div className="hidden print:block print:fixed print:inset-0 print:z-[9999] print:bg-white print:text-black print:p-8 text-[12pt] print-area">
      <div className="flex flex-col items-center mb-6 text-center">
        <div className="flex items-center justify-center gap-3 mb-2">
          {/* Logo atau Identitas RS bisa ditambahkan di sini */}
          <div className="flex flex-col items-center">
            <h1 className="text-xl font-bold uppercase tracking-wide">
              Instalasi Diagnostik Intervensi Kardiovaskular
            </h1>
            <h2 className="text-lg font-semibold uppercase">
              RSUD dr. M. Soewandhie - Surabaya
            </h2>
          </div>
        </div>
        <h3 className="text-md font-bold uppercase border-t-2 border-black pt-2 w-full mt-2">
          Catatan Pemakaian Alkes & Obat-Obatan
        </h3>
      </div>

      <div className="grid grid-cols-2 gap-y-2 mb-6 text-sm">
        <div className="flex">
          <span className="w-32 font-semibold">Nama Pasien</span>
          <span className="mr-2">:</span>
          <span className="flex-1 border-b border-gray-300 min-h-[1.2rem]">
            {drawerPasien}
          </span>
        </div>
        <div className="flex">
          <span className="w-32 font-semibold">Tanggal / Jam</span>
          <span className="mr-2">:</span>
          <span className="flex-1 border-b border-gray-300 min-h-[1.2rem]">
            {drawerDateTime
              ? new Date(drawerDateTime).toLocaleString("id-ID", {
                  dateStyle: "medium",
                  timeStyle: "short",
                })
              : "—"}
          </span>
        </div>
        <div className="flex">
          <span className="w-32 font-semibold">Dokter Operator</span>
          <span className="mr-2">:</span>
          <span className="flex-1 border-b border-gray-300 min-h-[1.2rem]">
            {drawerDokter}
          </span>
        </div>
        <div className="flex">
          <span className="w-32 font-semibold">Ruangan</span>
          <span className="mr-2">:</span>
          <span className="flex-1 border-b border-gray-300 min-h-[1.2rem]">
            {drawerRuangan}
          </span>
        </div>
      </div>

      <div className="mb-6">
        <h3 className="font-bold mb-2 uppercase text-xs tracking-wider border-b border-black pb-1">
          Daftar Barang Alkes
        </h3>
        <table className="w-full border-collapse border border-black text-[10pt]">
          <thead>
            <tr className="bg-gray-100">
              <th className="border border-black px-2 py-1 text-center w-8">
                No
              </th>
              <th className="border border-black px-2 py-1 text-left">
                Nama Barang
              </th>
              <th className="border border-black px-2 py-1 text-left">
                Kategori
              </th>
              <th className="border border-black px-2 py-1 text-left">
                LOT / Ukuran
              </th>
              <th className="border border-black px-2 py-1 text-center w-16">
                Resep
              </th>
              <th className="border border-black px-2 py-1 text-center w-16">
                Pakai
              </th>
              <th className="border border-black px-2 py-1 text-center w-20">
                Tipe
              </th>
            </tr>
          </thead>
          <tbody>
            {drawerLines
              .filter((l) => l.barang.trim())
              .map((line, idx) => (
                <tr key={line.lineId}>
                  <td className="border border-black px-2 py-1 text-center">
                    {idx + 1}
                  </td>
                  <td className="border border-black px-2 py-1">
                    {line.barang}
                  </td>
                  <td className="border border-black px-2 py-1">
                    {line.kategori || "—"}
                  </td>
                  <td className="border border-black px-2 py-1">
                    {[
                      line.lot && `L:${line.lot}`,
                      line.ukuran && `U:${line.ukuran}`,
                    ]
                      .filter(Boolean)
                      .join(" / ") || "—"}
                  </td>
                  <td className="border border-black px-2 py-1 text-center">
                    {line.qtyRencana}
                  </td>
                  <td className="border border-black px-2 py-1 text-center font-semibold">
                    {line.qtyDipakai}
                  </td>
                  <td className="border border-black px-2 py-1 text-center text-xs">
                    {line.tipe}
                  </td>
                </tr>
              ))}
            {drawerLines.filter((l) => l.barang.trim()).length === 0 && (
              <tr>
                <td
                  colSpan={7}
                  className="border border-black px-2 py-4 text-center text-gray-500 italic"
                >
                  Tidak ada data barang terinput.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {(() => {
        const hasObat = TEMPLATE_OBAT_ALKES.some(
          (row) =>
            (editingTemplateInputBarang.obatAlkes[row.id] || "")
              .replace(/\|/g, "")
              .trim().length > 0,
        );
        const hasKomponen = TEMPLATE_KOMPONEN.some(
          (row) =>
            (editingTemplateInputBarang.komponen[row.id] || "")
              .replace(/\|/g, "")
              .trim().length > 0,
        );

        if (!hasObat && !hasKomponen) return null;

        return (
          <div className="grid grid-cols-2 gap-4 mb-6">
            {hasObat && (
              <div>
                <h3 className="font-bold mb-2 uppercase text-[9pt] border-b border-black">
                  Obat / Alkes (Template)
                </h3>
                <table className="w-full border-collapse border border-black text-[9pt]">
                  <thead>
                    <tr className="bg-gray-50 text-[8pt]">
                      <th className="border border-black px-2 py-0.5 text-left">
                        Item
                      </th>
                      <th className="border border-black px-2 py-0.5 text-center w-16">
                        Jumlah
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {TEMPLATE_OBAT_ALKES.filter(
                      (row) =>
                        (editingTemplateInputBarang.obatAlkes[row.id] || "")
                          .replace(/\|/g, "")
                          .trim().length > 0,
                    ).map((row) => (
                      <tr key={row.id}>
                        <td className="border border-black px-2 py-0.5">
                          {row.label}
                        </td>
                        <td className="border border-black px-2 py-0.5 text-center">
                          {editingTemplateInputBarang.obatAlkes[row.id].replace(
                            /\|/g,
                            " / ",
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {hasKomponen && (
              <div>
                <h3 className="font-bold mb-2 uppercase text-[9pt] border-b border-black">
                  Komponen (Template)
                </h3>
                <table className="w-full border-collapse border border-black text-[9pt]">
                  <thead>
                    <tr className="bg-gray-50 text-[8pt]">
                      <th className="border border-black px-2 py-0.5 text-left">
                        Item
                      </th>
                      <th className="border border-black px-2 py-0.5 text-center w-16">
                        Jumlah
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {TEMPLATE_KOMPONEN.filter(
                      (row) =>
                        (editingTemplateInputBarang.komponen[row.id] || "")
                          .replace(/\|/g, "")
                          .trim().length > 0,
                    ).map((row) => (
                      <tr key={row.id}>
                        <td className="border border-black px-2 py-0.5">
                          {row.label}
                        </td>
                        <td className="border border-black px-2 py-0.5 text-center">
                          {editingTemplateInputBarang.komponen[row.id].replace(
                            /\|/g,
                            " / ",
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        );
      })()}

      <div className="mt-12 grid grid-cols-3 gap-8 text-center text-sm">
        <div>
          <p className="mb-16">Perawat / Petugas,</p>
          <div className="border-b border-black w-40 mx-auto"></div>
          <p className="mt-1 text-xs text-gray-500">( Nama Terang )</p>
        </div>
        <div></div>
        <div>
          <p className="mb-16">Dokter Operator,</p>
          <div className="border-b border-black w-40 mx-auto"></div>
          <p className="mt-1 font-semibold">
            {drawerDokter || "( Nama Terang )"}
          </p>
        </div>
      </div>

      <div className="fixed bottom-4 right-8 text-[8pt] italic text-gray-400 print:block hidden">
        Dicetak otomatis oleh Sistem IDIK Cathlab pada{" "}
        {new Date().toLocaleString("id-ID")}
      </div>
    </div>
  );

  const submitDrawerPemakaian = useCallback(async () => {
    if (drawerSaving) return;
    setDokterFieldInvalid(false);
    setRuanganFieldInvalid(false);
    const pasien = cleanFormText(drawerPasien);
    const dokterRaw = normalizeTindakanScalarField(drawerDokter);
    const ruanganRaw = normalizeTindakanScalarField(drawerRuangan);
    const dokterResolved =
      doctorOptions.length > 0
        ? resolveDoctorFromLooseInput(doctorOptions, dokterRaw)
        : null;
    const dokter = dokterResolved
      ? String(dokterResolved.nama_dokter).trim()
      : dokterRaw;
    const depo = DEFAULT_DRAWER_DEPO;

    const missing: string[] = [];
    if (!pasien) missing.push("Pasien");
    if (!dokterRaw) missing.push("Dokter / Operator");
    if (!ruanganRaw) missing.push("Ruangan");
    if (missing.length > 0) {
      setDokterFieldInvalid(!dokterRaw);
      setRuanganFieldInvalid(!ruanganRaw);
      void appAlert({
        variant: "warning",
        title: "Data belum lengkap",
        message:
          `Mohon isi: ${missing.join(", ")}.\n\n` +
          "Tips: teks yang terlihat di kolom harus Anda ketik atau pilih dari daftar (bukan hanya placeholder abu-abu).",
      });
      return;
    }

    const hasBarang = drawerLines.some(
      (l) => cleanFormText(l.barang).length > 0,
    );
    const isEdit = Boolean(existingOrderId?.trim());
    if (!hasBarang) {
      if (isEdit && existingOrderId) {
        onClose();
        const orderIdToDelete = existingOrderId.trim();
        const tid = tindakanId?.trim() ?? "";
        const savePromise = (async () => {
          const res = await fetch(
            `/api/pemakaian-orders/${encodeURIComponent(orderIdToDelete)}`,
            {
              method: "DELETE",
              credentials: "include",
              cache: "no-store",
            },
          );
          const j = (await res.json().catch(() => ({}))) as {
            ok?: boolean;
            message?: string;
          };
          if (!res.ok || !j?.ok) {
            throw new Error(
              typeof j?.message === "string"
                ? j.message
                : `Gagal menghapus order (HTTP ${res.status}).`,
            );
          }
          if (tid) onSaved?.({ tindakanId: tid, orderCleared: true });
          else onSaved?.();
          return "Order pemakaian dihapus — siap input ulang.";
        })();
        toast.promise(savePromise, {
          loading: "Menghapus order pemakaian...",
          success: (msg) => msg,
          error: (err) =>
            err instanceof Error ? err.message : "Gagal menghapus order.",
        });
        return;
      }
      void appAlert({
        variant: "warning",
        message:
          "Tambah minimal satu baris dengan nama barang terisi di kolom Barang.",
      });
      return;
    }

    // --- CHECK FOR SIMILAR ITEMS (FUZZY MATCH) ---
    const newItems = drawerLines.filter((l) => {
      const nama = cleanFormText(l.barang);
      if (!nama) return false;
      // Cek apakah nama ini ada di master (case-insensitive)
      return !barangVariantList.some(
        (v: MasterBarangPickRow) => v.nama.toLowerCase() === nama.toLowerCase(),
      );
    });

    for (const item of newItems) {
      const namaInput = cleanFormText(item.barang);
      // Cari yang mirip (misal mengandung kata yang sama)
      const similar = barangVariantList.find((v: MasterBarangPickRow) => {
        const n1 = namaInput.toLowerCase();
        const n2 = v.nama.toLowerCase();
        return n2.includes(n1) || n1.includes(n2);
      });

      if (similar) {
        const ok = await appConfirm({
          title: "Barang Serupa Ditemukan",
          message:
            `Anda menginput "${namaInput}", tetapi sistem menemukan barang serupa: "${similar.nama}".\n\n` +
            `Apakah Anda bermaksud menggunakan barang yang sudah ada, atau tetap ingin mendaftarkan "${namaInput}" sebagai barang baru?`,
          confirmLabel: `Tetap Daftarkan Baru`,
          cancelLabel: "Batal (Saya akan perbaiki)",
        });
        if (!ok) return;
      }
    }

    // Tab Komponen cathlab (katalog): sama seperti addRow di KomponenKatalogPanel — wajib kategori + nama barang; distributor opsional.
    const kkPanel = editingTemplateInputBarang.komponenKatalog ?? [];
    const invalidKatalogPanelRows = kkPanel.filter(
      (r) =>
        !cleanFormText(r.namaBarang) || !normalizeKategoriAlkesLine(r.kategori),
    );
    if (invalidKatalogPanelRows.length > 0) {
      void appAlert({
        variant: "warning",
        title: "Daftar komponen (katalog) belum lengkap",
        message:
          'Di tab Komponen cathlab, setiap baris wajib memiliki kategori alkes dan nama barang (distributor boleh kosong). Perbaiki baris yang masih "—" atau kosong.',
      });
      return;
    }

    // Validasi kategori & status: status hanya wajib jika select status tampil (ada distributor, bukan OBAT).
    const invalidLines = drawerLines.filter((l) => {
      if (!cleanFormText(l.barang)) return false;
      if (!l.kategori) return true;
      if (lineShowsKonsolidasiStatusSelect(l) && !l.status) return true;
      return false;
    });

    if (invalidLines.length > 0) {
      void appAlert({
        variant: "warning",
        title: "Kategori/Status belum lengkap",
        message:
          "Mohon pilih Kategori. Untuk status Konsolidasi/Non, isi Distributor dulu lalu pilih status.",
      });
      return;
    }

    // Validasi Keterangan NON KONSOLIDASI — sama syarat tampilan status/alasan: ada distributor, bukan katalog cathlab.
    const missingKetLines = drawerLines.filter((l) => {
      if (!cleanFormText(l.barang)) return false;
      if (!lineShowsKonsolidasiStatusSelect(l)) return false;
      if (isPemakaianLineObatKategori(l)) return false;
      if (drawerLineMatchesKomponenKatalogNama(l, komponenKatalogNamaKeySet))
        return false;
      return (
        l.status === "NON KONSOLIDASI" && !cleanFormText(l.keterangan ?? "")
      );
    });

    if (missingKetLines.length > 0) {
      void appAlert({
        variant: "warning",
        title: "Keterangan Wajib Diisi",
        message:
          "Untuk barang NON KONSOLIDASI, kolom Keterangan wajib diisi setelah distributor diisi, dan tidak berlaku untuk nama di daftar komponen cathlab.\n\n" +
          "Pilihan alasan:\n" +
          KETERANGAN_OPTIONS.map((opt) => `• ${opt}`).join("\n") +
          "\n\nAtau tuliskan alasan manual lainnya.",
      });
      return;
    }

    // Validasi Batch/LOT, Ukuran, ED wajib hanya untuk kategori STENT & BALLON (bukan WIRE/KATETER/GUIDING/dll.).
    const incompleteLines = drawerLines.filter((l) => {
      if (!cleanFormText(l.barang)) return false;
      if (isPemakaianLineObatKategori(l)) return false;
      if (drawerLineMatchesKomponenKatalogNama(l, komponenKatalogNamaKeySet))
        return false;
      if (!lineRequiresFullLotUkuranEd(l)) return false;
      const lot = cleanFormText(l.lot ?? "");
      const ukuran = cleanFormText(l.ukuran ?? "");
      const ed = cleanFormText(l.ed ?? "");

      const isLotEmpty = !lot || lot === "—" || lot === "-";
      const isUkuranEmpty = !ukuran || ukuran === "—" || ukuran === "-";
      const isEdEmpty = !ed || ed === "MM-YYYY" || ed === "—" || ed === "-";

      return isLotEmpty || isUkuranEmpty || isEdEmpty;
    });

    if (incompleteLines.length > 0) {
      void appAlert({
        variant: "warning",
        title: "Data Tabel Belum Lengkap",
        message:
          "Untuk kategori STENT dan BALLON, kolom Batch/LOT, Ukuran, dan ED wajib diisi (tidak boleh — atau kosong).\n\n" +
          "Kategori lain boleh menyimpan dengan kolom tersebut kosong.",
      });
      return;
    }

    const ruangan = ruanganRaw;
    const tanggalSaved = drawerDateTime;
    const templateInputBarangSaved = normalizeTemplateInputBarang(
      editingTemplateInputBarang,
    );

    // Tutup modal segera agar UI bersih (proses lanjut di background)
    onClose();

    const itemsPayload = drawerLines
      .filter((l) => cleanFormText(l.barang).length > 0)
      .map((line) => {
        const distributorManual = cleanFormText(line.distributor ?? "");
        const distributorResolved = distributorManual
          ? distributorManual
          : resolveDistributorFromBarangInput(
              line.barang,
              barangComboboxOptions,
              {
                distributor: line.distributor,
                lot: line.lot,
                ukuran: line.ukuran,
                ed: line.ed,
              },
              barangComboboxIndex,
            );
        return {
          ...line,
          distributor: distributorResolved || undefined,
        };
      });

    // Jalankan penyimpanan di background
    const savePromise = (async () => {
      // 1. Generate resume teks pemakaian
      const resumeText = buildPemakaianResumeText(itemsPayload);

      // 2. Sync resume + dokter/ruangan ke baris tindakan (jika ada tindakanId)
      if (tindakanId?.trim()) {
        try {
          const tindakanPatch: Record<string, string | null | boolean> = {
            pemakaian: resumeText,
          };
          if (dokter) tindakanPatch.dokter = dokter;
          if (ruangan) tindakanPatch.ruangan = ruangan;

          // Reverse sync checklist obat → cek_* (no overwrite field klinis terisi)
          try {
            const curRes = await fetch(
              `/api/tindakan/${encodeURIComponent(tindakanId.trim())}`,
              { credentials: "include" },
            );
            const curJson = (await curRes.json().catch(() => ({}))) as {
              ok?: boolean;
              data?: Record<string, unknown>;
            };
            const current = curJson.data ?? {};
            const {
              applyPemakaianChecklistToCek,
              CEK_OBAT_TEMPLATE_HEPARIN_ID,
              CEK_OBAT_TEMPLATE_NTG_ID,
            } = await import("@/lib/tindakan/cekObatPemakaianBridge");
            const oa = templateInputBarangSaved.obatAlkes ?? {};
            for (const kind of ["heparin", "ntg_cedocard"] as const) {
              const rowId =
                kind === "heparin"
                  ? CEK_OBAT_TEMPLATE_HEPARIN_ID
                  : CEK_OBAT_TEMPLATE_NTG_ID;
              const slot = String(oa[rowId] ?? "");
              const patch = applyPemakaianChecklistToCek({
                kind,
                slotValue: slot,
                current,
              });
              if (patch) Object.assign(tindakanPatch, patch);
            }
          } catch (revErr) {
            console.warn(
              "[PemakaianAlkesModal] Reverse sync cek obat gagal:",
              revErr,
            );
          }

          await fetch(
            `/api/tindakan/${encodeURIComponent(tindakanId.trim())}`,
            {
              method: "PATCH",
              credentials: "include",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(tindakanPatch),
            },
          );
        } catch (e) {
          console.warn(
            "[PemakaianAlkesModal] Gagal sync resume ke tindakan:",
            e,
          );
        }
      }

      if (isEdit && existingOrderId) {
        const res = await fetch(
          `/api/pemakaian-orders/${encodeURIComponent(existingOrderId)}`,
          {
            method: "PATCH",
            credentials: "include",
            cache: "no-store",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              tanggal: tanggalSaved,
              pasien,
              ruangan,
              dokter,
              depo,
              items: itemsPayload,
              templateInputBarang: templateInputBarangSaved,
              // Jika ada item REUSE, set status awal ke 'PROCESSING' jika sebelumnya null
              status_alkes_cssd: itemsPayload.some((l) => l.tipe === "R")
                ? "PROCESSING"
                : null,
            }),
          },
        );
        const j = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          message?: string;
        };
        if (!res.ok || !j?.ok) {
          throw new Error(
            typeof j?.message === "string"
              ? j.message
              : `Gagal menyimpan (HTTP ${res.status}).`,
          );
        }
        {
          const tid = tindakanId?.trim() ?? "";
          const oid = existingOrderId.trim();
          if (tid && oid)
            onSaved?.({
              tindakanId: tid,
              orderId: oid,
              dokter,
              ruangan,
            });
          else onSaved?.();
        }
        return `Order ${existingOrderId} telah diperbarui.`;
      }

      const res = await fetch("/api/pemakaian-orders", {
        method: "POST",
        credentials: "include",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "PEMAKAIAN",
          tanggal: tanggalSaved,
          pasien,
          ruangan,
          dokter,
          depo,
          items: itemsPayload,
          status_alkes_cssd: itemsPayload.some((l) => l.tipe === "R")
            ? "PROCESSING"
            : null,
          ...(tindakanId?.trim() ? { tindakanId: tindakanId.trim() } : {}),
          templateInputBarang: templateInputBarangSaved,
        }),
      });
      const j = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        message?: string;
        order?: { id?: string };
      };
      if (!res.ok || !j?.ok) {
        throw new Error(
          typeof j?.message === "string"
            ? j.message
            : `Gagal menyimpan (HTTP ${res.status}).`,
        );
      }
      const oid = typeof j.order?.id === "string" ? j.order.id : "";
      {
        const tid = tindakanId?.trim() ?? "";
        if (tid && oid)
          onSaved?.({
            tindakanId: tid,
            orderId: oid,
            dokter,
            ruangan,
          });
        else onSaved?.();
      }
      return oid
        ? `Order ${oid} berhasil tersimpan.`
        : "Order berhasil tersimpan.";
    })();

    toast.promise(savePromise, {
      loading: "Menyimpan data pemakaian...",
      success: (msg) => msg,
      error: (err) => (err instanceof Error ? err.message : "Gagal menyimpan."),
    });
  }, [
    drawerSaving,
    drawerPasien,
    drawerDokter,
    drawerRuangan,
    doctorOptions,
    drawerLines,
    barangVariantList,
    barangComboboxOptions,
    barangComboboxIndex,
    existingOrderId,
    drawerDateTime,
    editingTemplateInputBarang,
    onClose,
    tindakanId,
    onSaved,
    appAlert,
    appConfirm,
    komponenKatalogNamaKeySet,
  ]);

  // --- KEYBOARD SHORTCUTS ---
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      // ESC: Tutup modal (hanya jika picker/sub-modal tidak terbuka)
      if (e.key === "Escape") {
        if (
          !barangPickerOpen &&
          !tambahProdukOpen &&
          !masterBarangOpen &&
          !barangScanOpen
        ) {
          onClose();
        }
        return;
      }

      // F10 atau Ctrl+Enter: Simpan & Kirim
      if (e.key === "F10" || ((e.ctrlKey || e.metaKey) && e.key === "Enter")) {
        e.preventDefault();
        void submitDrawerPemakaian();
        return;
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    open,
    onClose,
    barangPickerOpen,
    tambahProdukOpen,
    masterBarangOpen,
    barangScanOpen,
    submitDrawerPemakaian,
  ]);

  if (!open) return null;

  const portalTarget = typeof document !== "undefined" ? document.body : null;

  const modalUi = (
    <>
      <style
        dangerouslySetInnerHTML={{
          __html: `
@media print {
  @page { margin: 12mm; size: A4 landscape; }
  body * { visibility: hidden !important; background-color: transparent !important; }
  .print-area, .print-area * { visibility: visible !important; }
  .print-area { 
    display: block !important;
    position: fixed !important; 
    left: 0 !important; 
    top: 0 !important; 
    width: 100vw !important; 
    height: 100vh !important;
    background-color: white !important; 
    z-index: 999999 !important;
    margin: 0 !important;
    padding: 12mm !important;
    color: black !important;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
  }
}
`,
        }}
      />
      <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-2 pb-[max(0.5rem,env(safe-area-inset-bottom,0px))] sm:p-4 print:hidden">
        <button
          suppressHydrationWarning
          type="button"
          className="absolute inset-0 bg-black/80 border-0 cursor-default p-0"
          aria-label="Tutup form"
          onClick={() => (!drawerSaving ? onClose() : undefined)}
        />
        <motion.div
          drag
          dragControls={dragControls}
          dragListener={false}
          dragMomentum={false}
          dragElastic={0.1}
          dragConstraints={{ left: -800, right: 800, top: -400, bottom: 400 }}
          initial={{ opacity: 0, scale: 0.95, y: 20 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 20 }}
          transition={{ 
            type: "spring", 
            damping: 20, 
            stiffness: 400,
            opacity: { duration: 0.15 }
          }}
          onClick={(e) => e.stopPropagation()}
          className="relative z-10 w-full max-w-[min(42rem,calc(100vw-1rem))] lg:max-w-6xl max-h-[min(92dvh,calc(100vh-1rem))] sm:max-h-[95dvh] bg-[#0f172a] border border-slate-700 rounded-t-2xl sm:rounded-3xl shadow-2xl overflow-hidden flex flex-col min-h-0"
        >
          {/* Header Section */}
          <div
            onPointerDown={(e) => {
              const target = e.target as HTMLElement;
              if (
                target.closest("button") ||
                target.closest("input") ||
                target.closest("select") ||
                target.closest("textarea") ||
                target.closest("a") ||
                target.closest("[role='button']") ||
                target.closest(".select-text")
              ) {
                return;
              }
              dragControls.start(e);
            }}
            className="px-5 py-4 border-b border-slate-800 bg-[#1e293b] flex items-center justify-between shrink-0 min-w-0 cursor-grab active:cursor-grabbing select-none"
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 bg-emerald-600/20 rounded-xl flex items-center justify-center border border-emerald-500/30 shadow-lg shrink-0">
                {existingOrderId ? (
                  <SquarePen className="h-5 w-5 text-emerald-400" />
                ) : (
                  <ClipboardList className="h-5 w-5 text-emerald-400" />
                )}
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 min-w-0 select-text cursor-text">
                  <h3 className="text-base font-bold text-slate-100 leading-tight truncate">
                    {existingOrderId
                      ? "Edit Pemakaian Alkes"
                      : "Input Pemakaian Alkes"}
                  </h3>
                  {kelasPembiayaan && (
                    <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-bold uppercase tracking-wide bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 shrink-0">
                      {kelasPembiayaan}
                    </span>
                  )}
                  {tindakanLabel && (
                    <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-bold uppercase tracking-wide bg-amber-500/15 text-amber-200 border border-amber-500/30 truncate max-w-xs sm:max-w-md">
                      {tindakanLabel}
                    </span>
                  )}
                </div>
                {diagnosa && (
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5 min-w-0 select-text cursor-text">
                    <span className="text-[11px] text-slate-300 font-medium uppercase truncate max-w-xs sm:max-w-md">
                      {diagnosa}
                    </span>
                  </div>
                )}
              </div>
            </div>
            <div className="flex items-center gap-3">
              <button
                suppressHydrationWarning
                type="button"
                disabled={drawerSaving}
                onMouseDown={(e) => {
                  e.preventDefault();
                  onClose();
                }}
                onClick={onClose}
                className="group relative flex h-9 items-center gap-2 overflow-hidden rounded-full bg-slate-800/50 pl-3 pr-4 transition-all hover:bg-red-500/10 hover:ring-1 hover:ring-red-500/30 disabled:opacity-50"
                aria-label="Tutup"
              >
                <div className="flex h-6 w-6 items-center justify-center rounded-full bg-slate-700/50 text-slate-400 transition-colors group-hover:bg-red-500 group-hover:text-white">
                  <X className="h-3.5 w-3.5" strokeWidth={3} />
                </div>
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 transition-colors group-hover:text-red-400">
                  Tutup
                </span>
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto custom-scrollbar overscroll-contain bg-[#0f172a]">
            <datalist id={distributorDatalistId}>
              {distributorNameSuggestions.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
            {/* Metadata Section */}
            <div className="p-5 grid grid-cols-1 md:grid-cols-4 gap-5 bg-[#162031] border-b border-slate-800">
              <div className="space-y-4">
                <LabeledField label="Nama Pasien / No. RM">
                  <input
                    type="text"
                    readOnly
                    value={drawerPasien}
                    aria-readonly="true"
                    className="w-full bg-[#0f172a]/80 border border-slate-700/80 text-slate-100 rounded-xl h-11 px-3 text-sm font-medium focus:outline-none cursor-default select-text"
                  />
                </LabeledField>
              </div>

              <div className="space-y-4">
                <LabeledField
                  label="Dokter / DPJP"
                  errorMessage={dokterFieldInvalid ? "Wajib diisi." : undefined}
                >
                  <DoctorCombobox
                    listboxId="tindakan-pemakaian-modal-doctor"
                    value={drawerDokter}
                    onChange={(v) => {
                      setDrawerDokter(v);
                      setDokterFieldInvalid(false);
                    }}
                    onInputBlur={(t) => {
                      const resolved =
                        doctorOptions.length > 0
                          ? resolveDoctorFromLooseInput(doctorOptions, t)
                          : null;
                      setDrawerDokter(
                        resolved ? formatDoctorLabel(resolved) : t.trim(),
                      );
                    }}
                    onSelectOption={(picked) => {
                      setDrawerDokter(formatDoctorLabel(picked));
                      setDokterFieldInvalid(false);
                    }}
                    options={doctorOptions}
                    loading={doctorLoading}
                    inputClassName={`bg-[#0f172a] border-slate-700 text-slate-100 rounded-xl h-11 ${
                      dokterFieldInvalid
                        ? "border-red-500/50 ring-1 ring-red-500/20"
                        : ""
                    }`}
                  />
                </LabeledField>
              </div>

              <div className="space-y-4">
                <LabeledField
                  label="Lokasi Ruangan"
                  errorMessage={
                    ruanganFieldInvalid ? "Wajib diisi." : undefined
                  }
                >
                  <RuanganCombobox
                    listboxId="tindakan-pemakaian-modal-ruangan"
                    value={drawerRuangan}
                    onChange={(v) => {
                      setDrawerRuangan(v);
                      setRuanganFieldInvalid(false);
                    }}
                    options={ruanganList}
                    loading={ruanganListLoading}
                    inputClassName={`bg-[#0f172a] border-slate-700 text-slate-100 rounded-xl h-11 ${
                      ruanganFieldInvalid
                        ? "border-red-500/50 ring-1 ring-red-500/20"
                        : ""
                    }`}
                  />
                </LabeledField>
              </div>

              <div className="bg-emerald-950/10 border border-emerald-900/20 rounded-2xl p-4 flex flex-col justify-between">
                <div>
                  <label className="block text-[10px] font-bold text-emerald-600 uppercase mb-1.5 tracking-wider">
                    Waktu Input
                  </label>
                  <DatetimeLocalPicker
                    value={drawerDateTime}
                    onChange={setDrawerDateTime}
                  />
                </div>
              </div>
            </div>

            <div className="p-5">
              <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-6 gap-4">
                <div className="flex items-center gap-2">
                  <button
                    suppressHydrationWarning
                    type="button"
                    onClick={() => setBarangScanOpen(true)}
                    className="px-4 py-2 bg-slate-800 text-slate-300 rounded-lg text-xs font-bold border border-slate-700 hover:bg-slate-700 flex items-center gap-2 transition-all shadow-sm"
                  >
                    <ScanLine className="h-3.5 w-3.5" /> Scan
                  </button>
                  <button
                    suppressHydrationWarning
                    type="button"
                    onClick={() => {
                      setBarangPickerOpen(true);
                      setBarangPickerQuery("");
                    }}
                    className="px-4 py-2 bg-[#059669] text-white rounded-lg text-xs font-bold flex items-center gap-2 shadow-lg shadow-emerald-900/30 hover:bg-[#10b981] transition-all transform hover:-translate-y-0.5"
                  >
                    <PlusCircle className="h-3.5 w-3.5" /> Tambah Manual
                  </button>
                  <button
                    suppressHydrationWarning
                    type="button"
                    onClick={handlePrint}
                    className="w-9 h-9 flex items-center justify-center bg-slate-800 text-slate-300 rounded-lg border border-slate-700 hover:bg-slate-700 transition-all"
                    title="Cetak"
                  >
                    <PrintIcon size={16} />
                  </button>
                </div>
              </div>

              <RincianBarangTemplateTabs
                tab={rincianBarangTab}
                onTabChange={setRincianBarangTab}
                rowsObatAlkes={TEMPLATE_OBAT_ALKES}
                rowsKomponen={TEMPLATE_KOMPONEN}
                obatAlkes={editingTemplateInputBarang.obatAlkes}
                komponen={editingTemplateInputBarang.komponen}
                onChangeObatAlkes={patchTemplateObatAlkes}
                onChangeKomponen={patchTemplateKomponen}
                komponenKatalogPanel={{
                  rows: editingTemplateInputBarang.komponenKatalog ?? [],
                  onChangeRows: patchKomponenKatalogRows,
                  distributorOptions: pemakaianModalDistOptions,
                  distributorsLoading: pemakaianModalDistLoading,
                  barangOptions: barangComboboxOptions,
                  barangLoading: barangVariantLoading,
                }}
              >
                <div className="overflow-x-auto custom-scrollbar border border-slate-200 rounded-xl bg-white shadow-sm">
                  <table className="w-full text-left border-collapse min-w-[1000px]">
                    <thead>
                      <tr className="bg-slate-50 text-[10px] uppercase font-bold text-slate-500 tracking-wider">
                        <th className="p-4 border-b border-r border-slate-200">
                          Detail Alkes / Produk
                        </th>
                        <th className="p-4 border-b border-r border-slate-200">
                          Batch / LOT
                        </th>
                        <th className="p-4 border-b border-r border-slate-200">
                          Ukuran
                        </th>
                        <th className="p-4 border-b border-r border-slate-200">
                          ED
                        </th>
                        <th className="p-4 border-b border-r border-slate-200 text-center w-32">
                          Qty Pakai
                        </th>
                        <th className="p-4 border-b border-r border-slate-200">
                          Distributor
                        </th>
                        <th className="p-4 border-b border-r border-slate-200 text-center w-24">
                          Tipe
                        </th>
                        <th className="p-4 border-b border-r border-slate-200">
                          Keterangan
                        </th>
                        <th className="p-4 border-b border-slate-200 text-center w-20">
                          Aksi
                        </th>
                      </tr>
                    </thead>
                    <tbody className="text-sm divide-y divide-slate-200">
                      {drawerLines.map((line, idx) => {
                        const isLast = idx === drawerLines.length - 1;
                        const isEmpty = !line.barang.trim();
                        return (
                          <tr
                            key={line.lineId}
                            className={cn(
                              "transition-colors group focus-within:bg-emerald-50/40 focus-within:border-l-4 focus-within:border-l-emerald-500",
                              isLast && isEmpty
                                ? "bg-slate-50/50"
                                : "hover:bg-slate-50/80",
                            )}
                          >
                            <td className="p-4 border-r border-slate-100">
                              <div className="max-w-[300px] flex items-center gap-2">
                                {isLast && isEmpty && (
                                  <Search className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                                )}
                                <div className="flex-1">
                                  <BarangVariantCombobox
                                    variant="table"
                                    listboxId={`tindakan-pemakaian-modal-barang-${line.lineId}`}
                                    autoFocus={
                                      line.lineId === drawerFocusLineId
                                    }
                                    onAutoFocusApplied={() =>
                                      releaseDrawerFocusLine(line.lineId)
                                    }
                                    value={line.barang}
                                    blurResolveLine={line}
                                    onChange={(nama) =>
                                      patchDrawerLine(line.lineId, {
                                        barang: nama,
                                      })
                                    }
                                    onKeyDown={(e) => {
                                      if (e.key === "Enter") {
                                        // Jika isLast, onPickVariant biasanya sudah menangani penambahan baris.
                                        // Tapi jika user hanya menekan Enter tanpa memilih dari list (misal menu tertutup),
                                        // kita bantu pindah baris di sini.
                                        if (isLast) {
                                          const nextId = newDrawerLineId();
                                          setDrawerFocusLineId(nextId);
                                          setDrawerLines((prev) => [
                                            ...prev,
                                            {
                                              lineId: nextId,
                                              barang: "",
                                              distributor: "",
                                              qtyRencana: 1,
                                              qtyDipakai: 1,
                                              tipe: "N",
                                            },
                                          ]);
                                        } else {
                                          const nextLine = drawerLines[idx + 1];
                                          if (nextLine) {
                                            setDrawerFocusLineId(
                                              nextLine.lineId,
                                            );
                                          }
                                        }
                                      }
                                    }}
                                    onPickVariant={(v: MasterBarangPickRow) => {
                                      const h = hargaFromPickRow(
                                        v,
                                        barangVariantList,
                                      );
                                      const kCat =
                                        kategoriAlkesFromVariantPickRow(v);

                                      // JANGAN menimpa LOT, Ukuran, ED jika sudah ada nilainya di baris (line)
                                      const currentLot = String(
                                        line.lot ?? "",
                                      ).trim();
                                      const currentUkuran = String(
                                        line.ukuran ?? "",
                                      ).trim();
                                      const currentEd = String(
                                        line.ed ?? "",
                                      ).trim();

                                      const isLotFilled =
                                        currentLot !== "" && currentLot !== "—";
                                      const isUkuranFilled =
                                        currentUkuran !== "" &&
                                        currentUkuran !== "—";
                                      const isEdFilled =
                                        currentEd !== "" &&
                                        currentEd !== "—" &&
                                        currentEd !== "MM-YYYY";

                                      const newStatus = v.is_konsolidasi
                                        ? "KONSOLIDASI"
                                        : "NON KONSOLIDASI";
                                      const isObatLine =
                                        normalizeKategoriAlkesLine(
                                          kCat || "",
                                        ) === "OBAT";

                                      let rawUkuran =
                                        v.ukuran?.trim() &&
                                        v.ukuran.trim() !== "-" &&
                                        v.ukuran.trim() !== "—"
                                          ? v.ukuran.trim()
                                          : line.ukuran;

                                      if (
                                        rawUkuran &&
                                        /(\d+(?:\.\d+)?)\s*[xX]\s*(\d+)/.test(
                                          rawUkuran,
                                        )
                                      ) {
                                        rawUkuran = rawUkuran.replace(
                                          /(\d+(?:\.\d+)?)\s*[xX]\s*(\d+)/,
                                          "$1 x $2",
                                        );
                                      }

                                      patchDrawerLine(line.lineId, {
                                        barang: v.nama.trim(),
                                        kategori: kCat || undefined,
                                        ...(!isObatLine
                                          ? {
                                              status: newStatus,
                                              isKonsolidasi: !!v.is_konsolidasi,
                                              keterangan:
                                                newStatus === "KONSOLIDASI"
                                                  ? "Permintaan User"
                                                  : line.keterangan,
                                            }
                                          : {}),
                                        distributor:
                                          v.distributor_nama?.trim() ||
                                          undefined,
                                        lot:
                                          v.lot?.trim() &&
                                          v.lot.trim() !== "-" &&
                                          v.lot.trim() !== "—"
                                            ? v.lot.trim()
                                            : line.lot,
                                        ukuran: rawUkuran,
                                        ed:
                                          v.ed?.trim() &&
                                          v.ed.trim() !== "-" &&
                                          v.ed.trim() !== "—" &&
                                          v.ed.trim() !== "MM-YYYY"
                                            ? v.ed.trim()
                                            : line.ed,
                                        harga: h,
                                      });
                                      if (isLast) {
                                        const nextId = newDrawerLineId();
                                        setDrawerFocusLineId(nextId);
                                        setDrawerLines((prev) => [
                                          ...prev,
                                          {
                                            lineId: nextId,
                                            barang: "",
                                            distributor: "",
                                            qtyRencana: 1,
                                            qtyDipakai: 1,
                                            tipe: "N",
                                          },
                                        ]);
                                      } else {
                                        const nextLine = drawerLines[idx + 1];
                                        if (nextLine) {
                                          setDrawerFocusLineId(nextLine.lineId);
                                        }
                                      }
                                    }}
                                    options={barangComboboxOptions}
                                    loading={barangVariantLoading}
                                    inputClassName="bg-transparent border-none p-0 text-black font-extrabold uppercase text-sm focus:ring-0 placeholder:text-slate-300 transition-all"
                                  />
                                  {!isEmpty && (
                                    <div className="mt-1 flex flex-col gap-1">
                                      <select
                                        value={line.kategori || ""}
                                        onFocus={clearDrawerFocusLine}
                                        onChange={(e) =>
                                          patchDrawerLine(line.lineId, {
                                            kategori:
                                              e.target.value || undefined,
                                          })
                                        }
                                        className={cn(
                                          "text-[9px] font-bold px-1.5 py-0.5 rounded border-none focus:ring-1 focus:ring-emerald-500 cursor-pointer appearance-none",
                                          line.kategori &&
                                            line.kategori !== "Pilih Kategori"
                                            ? "bg-slate-100 text-slate-700"
                                            : "bg-red-50 text-red-500 ring-1 ring-red-200",
                                        )}
                                      >
                                        <option value="">Pilih Kategori</option>
                                        {DISTRIBUTOR_PRODUK_KATEGORI.map(
                                          (cat) => (
                                            <option key={cat} value={cat}>
                                              {cat}
                                            </option>
                                          ),
                                        )}
                                      </select>
                                      {lineShowsKonsolidasiStatusSelect(
                                        line,
                                      ) ? (
                                        <select
                                          value={line.status || ""}
                                          onFocus={clearDrawerFocusLine}
                                          onChange={(e) => {
                                            const newStatus = e.target.value;
                                            const patch: Partial<PemakaianLine> =
                                              {
                                                status: newStatus || undefined,
                                                isKonsolidasi:
                                                  newStatus === "KONSOLIDASI"
                                                    ? true
                                                    : newStatus ===
                                                        "NON KONSOLIDASI"
                                                      ? false
                                                      : undefined,
                                              };
                                            if (newStatus === "KONSOLIDASI") {
                                              patch.keterangan =
                                                "Permintaan User";
                                            }
                                            patchDrawerLine(line.lineId, patch);
                                          }}
                                          className={cn(
                                            "text-[9px] font-bold px-1.5 py-0.5 rounded border-none focus:ring-1 cursor-pointer appearance-none",
                                            line.status === "KONSOLIDASI"
                                              ? "bg-emerald-100 text-emerald-700 focus:ring-emerald-500"
                                              : line.status ===
                                                  "NON KONSOLIDASI"
                                                ? "bg-blue-100 text-blue-700 focus:ring-blue-500"
                                                : "bg-slate-100 text-slate-600 focus:ring-slate-500",
                                          )}
                                        >
                                          <option value="">Pilih Status</option>
                                          <option value="KONSOLIDASI">
                                            KONSOLIDASI
                                          </option>
                                          <option value="NON KONSOLIDASI">
                                            NON KONSOLIDASI
                                          </option>
                                        </select>
                                      ) : null}
                                    </div>
                                  )}
                                </div>
                              </div>
                            </td>
                            <td className="p-4 border-r border-slate-100">
                              <input
                                type="text"
                                value={line.lot ?? ""}
                                onFocus={clearDrawerFocusLine}
                                onChange={(e) =>
                                  patchDrawerLine(line.lineId, {
                                    lot:
                                      e.target.value
                                        .toUpperCase()
                                        .trim() || undefined,
                                  })
                                }
                                placeholder="—"
                                className="bg-white text-black px-3 py-2 rounded-lg font-mono text-sm font-bold border border-slate-200 w-full focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/30 transition-all shadow-sm focus:outline-none origin-left focus:scale-[2.0] focus:w-[150%] focus:z-50 focus:relative focus:shadow-2xl focus:bg-white"
                              />
                            </td>
                            <td className="p-4 border-r border-slate-100">
                              <input
                                type="text"
                                value={line.ukuran ?? ""}
                                onFocus={clearDrawerFocusLine}
                                onChange={(e) => {
                                  let val = e.target.value;
                                  // Pastikan spasi di sekitar 'x' atau 'X'
                                  // misal 2.0x10 atau 2.0X10 -> 2.0 x 10
                                  if (
                                    /(\d+(?:\.\d+)?)\s*[xX]\s*(\d+)/.test(val)
                                  ) {
                                    val = val.replace(
                                      /(\d+(?:\.\d+)?)\s*[xX]\s*(\d+)/,
                                      "$1 x $2",
                                    );
                                  }
                                  patchDrawerLine(line.lineId, {
                                    ukuran: val || undefined,
                                  });
                                }}
                                placeholder="—"
                                className="bg-white text-black px-3 py-2 rounded-lg font-mono text-sm font-bold border border-slate-200 w-full focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/30 transition-all shadow-sm focus:outline-none origin-left focus:scale-[2.0] focus:w-[150%] focus:z-50 focus:relative focus:shadow-2xl focus:bg-white"
                              />
                            </td>
                            <td className="p-4 border-r border-slate-100">
                              <input
                                type="text"
                                value={line.ed ?? ""}
                                onFocus={clearDrawerFocusLine}
                                onChange={(e) =>
                                  patchDrawerLine(line.lineId, {
                                    ed: e.target.value.trim() || undefined,
                                  })
                                }
                                placeholder="MM-YYYY"
                                className={cn(
                                  "bg-white border rounded-lg px-3 py-2 font-bold text-sm w-full focus:ring-2 focus:ring-emerald-500/30 transition-all shadow-sm focus:outline-none origin-left focus:scale-[2.0] focus:w-[150%] focus:z-50 focus:relative focus:shadow-2xl focus:bg-white",
                                  !cleanFormText(line.ed ?? "") ||
                                    line.ed === "MM-YYYY" ||
                                    line.ed === "—"
                                    ? "text-red-500 border-red-200 placeholder:text-red-300"
                                    : "text-black border-slate-200",
                                )}
                              />
                            </td>
                            <td className="p-4 border-r border-slate-100">
                              <div className="flex items-center bg-white rounded-lg border border-slate-300 overflow-hidden w-24 mx-auto shadow-sm transition-all focus-within:ring-2 focus-within:ring-emerald-500/30 origin-center focus-within:scale-[2.0] focus-within:z-50 focus-within:relative focus-within:shadow-xl focus-within:border-emerald-500">
                                <button
                                  type="button"
                                  onClick={() =>
                                    patchDrawerLine(line.lineId, {
                                      qtyDipakai: Math.max(
                                        0,
                                        line.qtyDipakai - 1,
                                      ),
                                    })
                                  }
                                  className="w-8 h-8 flex items-center justify-center hover:bg-slate-50 text-slate-500 transition-colors border-r border-slate-200"
                                >
                                  <span className="text-lg font-bold">−</span>
                                </button>
                                <input
                                  type="number"
                                  value={line.qtyDipakai}
                                  onFocus={clearDrawerFocusLine}
                                  onChange={(e) =>
                                    patchDrawerLine(line.lineId, {
                                      qtyDipakai: Math.max(
                                        0,
                                        Number(e.target.value) || 0,
                                      ),
                                    })
                                  }
                                  className="flex-1 min-w-0 bg-transparent border-none text-center text-xs font-bold focus:ring-0 text-black [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none p-0"
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    patchDrawerLine(line.lineId, {
                                      qtyDipakai: line.qtyDipakai + 1,
                                    })
                                  }
                                  className="w-8 h-8 flex items-center justify-center hover:bg-slate-50 text-slate-500 transition-colors border-l border-slate-200"
                                >
                                  <span className="text-lg font-bold">+</span>
                                </button>
                              </div>
                            </td>
                            <td className="p-4 border-r border-slate-100">
                              <input
                                type="text"
                                list={distributorDatalistId}
                                value={line.distributor ?? ""}
                                onFocus={clearDrawerFocusLine}
                                onChange={(e) => {
                                  const v = e.target.value || undefined;
                                  const patch: Partial<PemakaianLine> = {
                                    distributor: v,
                                  };
                                  if (
                                    !cleanFormText(v ?? "") &&
                                    !isPemakaianLineObatKategori(line)
                                  ) {
                                    patch.status = undefined;
                                    patch.isKonsolidasi = undefined;
                                    patch.keterangan = undefined;
                                  }
                                  patchDrawerLine(line.lineId, patch);
                                }}
                                autoComplete="off"
                                aria-autocomplete="list"
                                className="bg-white border border-slate-200 rounded px-2.5 py-1.5 text-xs text-black italic w-full focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/30 focus:outline-none transition-all origin-left focus:scale-[2.0] focus:w-[150%] focus:z-50 focus:relative focus:shadow-2xl focus:bg-white"
                                placeholder="Distributor..."
                              />
                            </td>
                            <td className="p-4 text-center border-r border-slate-100">
                              <select
                                value={line.tipe}
                                onFocus={clearDrawerFocusLine}
                                onChange={(e) =>
                                  patchDrawerLine(line.lineId, {
                                    tipe: e.target.value as any,
                                  })
                                }
                                className={cn(
                                  "border text-black text-xs font-bold rounded-lg px-2 py-1 focus:ring-2 transition-all appearance-none cursor-pointer w-12 text-center focus:outline-none origin-left focus:scale-[2.0] focus:w-[150%] focus:z-50 focus:relative focus:shadow-2xl",
                                  line.tipe === "N"
                                    ? "bg-emerald-50 border-emerald-200 text-emerald-700 focus:ring-emerald-500/20"
                                    : line.tipe === "R"
                                      ? "bg-blue-50 border-blue-200 text-blue-700 focus:ring-blue-500/20"
                                      : "bg-red-50 border-red-200 text-red-700 focus:ring-red-500/20",
                                )}
                              >
                                <option value="N">N</option>
                                <option value="R">R</option>
                                <option value="B">B</option>
                              </select>
                            </td>
                            <td className="p-4 border-r border-slate-100">
                              <div className="flex flex-col gap-1">
                                <div className="relative">
                                  <input
                                    type="text"
                                    value={line.keterangan ?? ""}
                                    onFocus={clearDrawerFocusLine}
                                    onChange={(e) =>
                                      patchDrawerLine(line.lineId, {
                                        keterangan: e.target.value || undefined,
                                      })
                                    }
                                    className={cn(
                                      "bg-white border rounded px-2.5 py-1.5 text-xs text-black w-full focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/30 focus:outline-none transition-all origin-left focus:scale-[2.0] focus:w-[150%] focus:z-50 focus:relative focus:shadow-2xl focus:bg-white",
                                      lineShowsKonsolidasiStatusSelect(line) &&
                                        line.status === "NON KONSOLIDASI" &&
                                        !isPemakaianLineObatKategori(line) &&
                                        !drawerLineMatchesKomponenKatalogNama(
                                          line,
                                          komponenKatalogNamaKeySet,
                                        ) &&
                                        !cleanFormText(line.keterangan ?? "")
                                        ? "border-red-300 bg-red-50/30 placeholder:text-red-400"
                                        : "border-slate-200",
                                    )}
                                    placeholder={
                                      lineShowsKonsolidasiStatusSelect(line) &&
                                      line.status === "NON KONSOLIDASI" &&
                                      !isPemakaianLineObatKategori(line) &&
                                      !drawerLineMatchesKomponenKatalogNama(
                                        line,
                                        komponenKatalogNamaKeySet,
                                      )
                                        ? "Wajib isi alasan..."
                                        : "Catatan..."
                                    }
                                  />
                                </div>
                                {lineShowsKonsolidasiStatusSelect(line) ? (
                                  <select
                                    value={
                                      KETERANGAN_OPTIONS.includes(
                                        line.keterangan ?? "",
                                      )
                                        ? line.keterangan
                                        : ""
                                    }
                                    onChange={(e) => {
                                      patchDrawerLine(line.lineId, {
                                        keterangan: e.target.value || undefined,
                                      });
                                    }}
                                    className="text-xs bg-slate-50 text-slate-700 border-slate-200 rounded px-1.5 py-1 focus:ring-2 focus:ring-emerald-500 cursor-pointer transition-all origin-center focus:scale-[2.0] focus:z-50 focus:relative focus:shadow-xl"
                                  >
                                    <option value="">Pilih Alasan</option>
                                    {KETERANGAN_OPTIONS.map((opt) => (
                                      <option
                                        key={opt}
                                        value={opt}
                                        className="text-sm font-bold bg-white text-black hover:bg-emerald-50"
                                      >
                                        {opt}
                                      </option>
                                    ))}
                                  </select>
                                ) : null}
                              </div>
                            </td>
                            <td className="p-4 text-center">
                              <button
                                type="button"
                                onClick={() => removeDrawerLine(line.lineId)}
                                className="text-red-400 hover:text-red-600 hover:bg-red-50 p-2 rounded-lg transition-all"
                                title="Hapus baris"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}

                      {/* Baris Tambah Manual */}
                      <tr className="bg-slate-50/30">
                        <td colSpan={9} className="p-3">
                          <button
                            type="button"
                            onClick={addManualEmptyRow}
                            className="w-full py-3 border-2 border-dashed border-emerald-200 rounded-xl text-[11px] font-bold text-emerald-600 bg-emerald-50/30 hover:border-emerald-400 hover:text-emerald-700 hover:bg-emerald-50 hover:shadow-md hover:shadow-emerald-100 transition-all flex items-center justify-center gap-2 uppercase tracking-[0.15em] group"
                          >
                            <Plus className="h-4 w-4 text-emerald-500 group-hover:scale-125 transition-transform" />
                            Tambah Baris Baru (Isi Manual)
                          </button>
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>

                {/* Summary Section */}
                <div className="mt-6 p-4 rounded-xl bg-white border border-slate-200 shadow-sm flex justify-between items-center">
                  <div className="flex items-center gap-6">
                    <div className="text-center px-4 border-r border-slate-100">
                      <div className="text-[10px] text-slate-400 uppercase font-bold mb-1 tracking-wider">
                        Total Jenis
                      </div>
                      <div className="text-lg font-bold text-black leading-none">
                        {drawerLines.filter((l) => l.barang.trim()).length}
                      </div>
                    </div>
                    <div className="text-center px-4">
                      <div className="text-[10px] text-slate-400 uppercase font-bold mb-1 tracking-wider">
                        Total Qty Pakai
                      </div>
                      <div className="text-lg font-bold text-emerald-600 leading-none">
                        {drawerLines
                          .filter((l) => l.barang.trim())
                          .reduce((a, l) => a + l.qtyDipakai, 0)}
                      </div>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setMasterBarangOpen(true)}
                      className="px-4 py-2 text-[10px] font-bold text-slate-500 bg-slate-50 rounded-lg hover:bg-slate-100 transition-all uppercase tracking-widest border border-slate-200"
                    >
                      Buka Distributor Barang
                    </button>
                  </div>
                </div>
              </RincianBarangTemplateTabs>
            </div>
          </div>

          {/* Footer Section */}
          <div className="p-6 bg-[#0f172a] border-t border-slate-800 flex flex-col md:flex-row justify-between items-center gap-4 shrink-0">
            <div className="flex items-center gap-3">
              <div className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></div>
              <span className="text-[10px] text-slate-500 font-medium italic">
                Sistem tersinkronisasi dengan database Farmasi...
              </span>
            </div>
            <div className="flex gap-3 w-full md:w-auto">
              <button
                type="button"
                onClick={onClose}
                disabled={drawerSaving}
                className="flex-1 md:flex-none px-6 py-2.5 rounded-xl text-[11px] font-bold text-slate-400 hover:bg-slate-800 border border-slate-700 transition-all uppercase tracking-wider disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => {
                  const msg = buildWhatsAppReport(
                    drawerPasien,
                    drawerDokter,
                    drawerLines.filter((l) => l.barang.trim()),
                  );
                  // Gunakan nomor default atau minta input? Kita asumsikan ada grup WA.
                  // Untuk demo, kita pakai nomor dummy atau biarkan user pilih di WA.
                  sendWhatsAppMessage("", msg);
                }}
                className="flex-1 md:flex-none px-6 py-2.5 bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-400 border border-emerald-500/30 rounded-xl text-[11px] font-bold flex items-center justify-center gap-2 uppercase tracking-widest transition-all"
              >
                <i className="fab fa-whatsapp text-sm"></i>
                Kirim WA
              </button>
              <button
                type="button"
                onClick={() => void submitDrawerPemakaian()}
                disabled={drawerSaving}
                className="flex-1 md:flex-none px-10 py-2.5 bg-[#059669] hover:bg-[#10b981] text-white rounded-xl text-[11px] font-bold shadow-xl shadow-emerald-900/40 flex items-center justify-center gap-2 uppercase tracking-widest transition-all transform hover:-translate-y-0.5 disabled:opacity-50"
              >
                {drawerSaving ? (
                  "Menyimpan..."
                ) : (
                  <>
                    <i className="fas fa-save text-sm"></i>
                    {existingOrderId
                      ? "Simpan Perubahan (F10)"
                      : "Simpan & Kirim Data (F10)"}
                  </>
                )}
              </button>
            </div>
          </div>
        </motion.div>
      </div>

      {barangPickerOpen ? (
        <div
          className={`fixed inset-0 ${UI_LAYERS.modalTop} flex items-end sm:items-center justify-center p-3 bg-black/80 print:hidden`}
          role="dialog"
          aria-modal="true"
          aria-labelledby="tindakan-pemakaian-barang-picker-title"
          onClick={closeBarangPicker}
        >
          <div
            className="w-full max-w-lg max-h-[min(420px,70vh)] flex flex-col rounded-2xl border border-white/15 bg-[#0a1628] shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-3 py-2.5 border-b border-white/10 flex items-center justify-between gap-2 shrink-0">
              <h4
                id="tindakan-pemakaian-barang-picker-title"
                className="text-[11px] font-semibold text-[#E8C547]"
              >
                Cari &amp; tambah barang
              </h4>
              <button
                suppressHydrationWarning
                type="button"
                onClick={closeBarangPicker}
                className="rounded-lg p-1 text-white/85 hover:bg-white/10 hover:text-white"
                aria-label="Tutup"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="px-3 py-2 border-b border-white/10 shrink-0">
              <div className="relative">
                <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-white/85 pointer-events-none" />
                <input
                  type="search"
                  value={barangPickerQuery}
                  onChange={(e) => setBarangPickerQuery(e.target.value)}
                  placeholder="Nama, kode, barcode, LOT, ukuran, ED, distributor…"
                  className="w-full rounded-lg border border-white/15 bg-black/40 py-2 pl-8 pr-11 text-[11px] text-white placeholder:text-white/90 focus:outline-none focus:ring-1 focus:ring-[#E8C547]/50"
                  autoFocus
                />
                <button
                  suppressHydrationWarning
                  type="button"
                  onClick={() => setBarangScanOpen(true)}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-teal-300/90 hover:bg-white/10 hover:text-[#E8C547] focus:outline-none focus:ring-1 focus:ring-[#E8C547]/50"
                  aria-label="Pindai barcode atau QR dengan kamera"
                  title="Pindai barcode / QR"
                >
                  <ScanLine className="h-3.5 w-3.5" aria-hidden />
                </button>
              </div>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain">
              {barangVariantLoading ? (
                <p className="px-3 py-6 text-center text-[11px] text-white/85">
                  Memuat katalog…
                </p>
              ) : filteredBarangPicks.length === 0 ? (
                <div className="px-3 py-6 text-center">
                  <p className="text-[11px] text-white/85 dark:text-white/90">
                    {barangComboboxOptions.length === 0
                      ? "Belum ada data master / mapping distributor."
                      : "Tidak ada baris yang cocok dengan pencarian."}
                  </p>
                  <button
                    suppressHydrationWarning
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      const d = barangPickerQuery.trim();
                      setTambahProdukDraft(d);
                      window.setTimeout(() => setTambahProdukOpen(true), 0);
                    }}
                    onKeyDown={(e) => {
                      if (e.key !== "Enter" && e.key !== " ") return;
                      e.preventDefault();
                      e.stopPropagation();
                      const d = barangPickerQuery.trim();
                      setTambahProdukDraft(d);
                      window.setTimeout(() => setTambahProdukOpen(true), 0);
                    }}
                    className="mt-3 inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#E8C547]/40 bg-[#E8C547]/10 px-3 py-2 text-[10px] font-semibold text-[#E8C547] hover:bg-[#E8C547]/20"
                  >
                    <PackagePlus className="h-3.5 w-3.5" aria-hidden />
                    Tambah produk
                  </button>
                </div>
              ) : (
                <ul className="py-1">
                  {filteredBarangPicks.map((v: MasterBarangPickRow) => (
                    <li key={v.pickId}>
                      <button
                        suppressHydrationWarning
                        type="button"
                        onClick={() => applyBarangPick(v)}
                        className="w-full text-left px-3 py-2 hover:bg-[#E8C547]/15 focus:bg-[#E8C547]/20 focus:outline-none border-b border-white/[0.06] last:border-0"
                      >
                        <span className="block text-[11px] font-medium text-white/95">
                          {v.nama}
                        </span>
                        <span className="block text-[9px] text-white/85 mt-0.5 space-x-1">
                          {[v.kode && `Kode: ${v.kode}`, v.jenis]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                        {(v.lot || v.ukuran || v.ed || v.distributor_nama) && (
                          <span className="block text-[9px] text-teal-200/90 mt-0.5">
                            {[
                              v.lot && `LOT ${v.lot}`,
                              v.ukuran && `Uk. ${v.ukuran}`,
                              v.ed && `ED ${v.ed}`,
                              v.distributor_nama && v.distributor_nama,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="px-3 py-2 border-t border-white/10 flex flex-wrap gap-2 justify-between items-center shrink-0">
              <button
                suppressHydrationWarning
                type="button"
                onClick={addEmptyLineFromPicker}
                className="text-[10px] text-white/85 hover:text-[#E8C547] underline underline-offset-2"
              >
                Baris kosong (isi manual)
              </button>
              <button
                suppressHydrationWarning
                type="button"
                onClick={closeBarangPicker}
                className="px-2.5 py-1 rounded-lg text-[10px] border border-white/20 text-white/85 hover:bg-white/5"
              >
                Batal
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {tambahProdukOpen ? (
        <div
          className={`fixed inset-0 ${UI_LAYERS.dialogOverlayTop} flex items-end sm:items-center justify-center p-3 bg-black/80 print:hidden`}
          role="dialog"
          aria-modal="true"
          aria-labelledby="tindakan-alkes-tambah-produk-title"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setTambahProdukOpen(false);
          }}
        >
          <div
            className={`relative w-full max-w-md rounded-2xl border border-white/15 bg-[#0a1628] shadow-2xl overflow-hidden ${UI_LAYERS.dialogContentTop}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-3 py-2.5 border-b border-white/10 flex items-center justify-between gap-2">
              <h4
                id="tindakan-alkes-tambah-produk-title"
                className="text-[11px] font-semibold text-[#E8C547]"
              >
                Tambah produk (master &amp; distributor)
              </h4>
              <button
                suppressHydrationWarning
                type="button"
                onClick={() => setTambahProdukOpen(false)}
                className="rounded-lg p-1 text-white/85 hover:bg-white/10 hover:text-white"
                aria-label="Tutup"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="px-3 py-3 space-y-2 text-[11px] text-white/90 dark:text-white">
              <p>
                Barang belum ada di katalog master / mapping distributor. Anda
                bisa menambahkannya di Master Barang, di panel distributor
                (produk &amp; stok), atau melanjutkan lewat pencarian &amp;
                baris manual.
              </p>
              {tambahProdukDraft.trim() ? (
                <p className="rounded-lg border border-white/10 bg-black/30 px-2 py-1.5 font-mono text-[10px] text-white/90 break-all">
                  {tambahProdukDraft.trim()}
                </p>
              ) : null}
            </div>
            <div className="px-3 py-2.5 border-t border-white/10 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:justify-end">
              <Link
                href={
                  tambahProdukDraft.trim()
                    ? `/distributor/barang?nama=${encodeURIComponent(tambahProdukDraft.trim())}`
                    : "/distributor/barang"
                }
                target="_blank"
                rel="noopener noreferrer"
                className="w-full sm:w-auto inline-flex items-center justify-center px-3 py-2 rounded-lg text-[10px] font-semibold bg-gradient-to-r from-[#0ea5e9] via-[#22d3ee] to-[#2dd4bf] text-[#0a0f18] hover:opacity-95"
              >
                Tambah Produk Distributor
              </Link>
              <Link
                href="/distributor/barang"
                target="_blank"
                rel="noopener noreferrer"
                className="w-full sm:w-auto inline-flex items-center justify-center px-3 py-2 rounded-lg text-[10px] font-semibold bg-gradient-to-r from-[#C9A227] via-[#E8C547] to-[#2dd4bf] text-[#0a0f18] hover:opacity-95"
              >
                Buka Distributor Barang
              </Link>
              <button
                suppressHydrationWarning
                type="button"
                onClick={() => {
                  setBarangPickerQuery(tambahProdukDraft);
                  setTambahProdukOpen(false);
                  setBarangPickerOpen(true);
                }}
                className="w-full sm:w-auto px-3 py-2 rounded-lg text-[10px] border border-white/20 text-white/90 hover:bg-white/10"
              >
                Cari &amp; tambah barang (manual)
              </button>
              <button
                suppressHydrationWarning
                type="button"
                onClick={() => setTambahProdukOpen(false)}
                className="w-full sm:w-auto px-3 py-2 rounded-lg text-[10px] border border-white/20 text-white/85 hover:bg-white/5"
              >
                Batal
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <ScanBarcodeQRDialog
        open={barangScanOpen}
        onClose={() => setBarangScanOpen(false)}
        onDecoded={handleBarangScanDecoded}
      />

      <Dialog open={masterBarangOpen} onOpenChange={setMasterBarangOpen}>
        <DialogContent
          className={cn(
            "max-h-[90vh] w-[min(100vw-1rem,75rem)] max-w-[75rem] border p-0",
            "border-slate-300/60 bg-white/98 dark:border-amber-500/35 dark:bg-black/80",
            UI_LAYERS.modalTop,
          )}
        >
          <div className="flex flex-col gap-3 p-3 sm:p-4">
            <DialogHeader className="space-y-2 pr-8 text-left">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <PackageSearch className="h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
                  <DialogTitle className="text-slate-900 dark:text-white">
                    Distributor Barang
                  </DialogTitle>
                </div>
                <button
                  type="button"
                  aria-label="Tutup"
                  onClick={() => setMasterBarangOpen(false)}
                  className={cn(
                    "rounded-lg p-1.5 transition",
                    "text-slate-500 hover:bg-slate-100 hover:text-slate-800",
                    "dark:text-white/85 dark:hover:bg-white/10 dark:hover:text-white",
                  )}
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              <DialogDescription className="sr-only">
                Panel Distributor Barang.
              </DialogDescription>
            </DialogHeader>

            <div
              className={cn(
                "rounded-xl border p-2",
                "border-slate-300 bg-white",
                "dark:border-amber-700/50 dark:bg-black/60",
              )}
            >
              <div className="mb-2 flex items-center justify-between gap-2">
                <p className="truncate text-xs font-bold text-slate-800 dark:text-white">
                  Panel aktif: /distributor/barang
                </p>
                <Link
                  href="/distributor/barang"
                  target="_blank"
                  className={cn(
                    "rounded-md border px-2 py-1 text-[11px] font-bold transition",
                    "border-slate-300 text-slate-700 hover:bg-slate-100",
                    "dark:border-amber-700/50 dark:text-white dark:hover:bg-amber-950/40",
                  )}
                >
                  Buka penuh
                </Link>
              </div>
              <iframe
                title="Distributor Barang"
                src="/distributor/barang"
                className="h-[65vh] w-full rounded-lg border border-slate-200 bg-white dark:border-amber-700/40 dark:bg-black"
              />
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {printOnlyUi}
    </>
  );

  return portalTarget ? createPortal(modalUi, portalTarget) : null;
}
