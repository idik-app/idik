"use client";

import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import type { Pasien } from "@/app/dashboard/pasien/types/pasien";
import { pasienSchema } from "@/app/dashboard/pasien/data/pasienValidation";
import { formatTanggalLahirFromDb } from "@/app/dashboard/pasien/data/pasienSchema";
import { hitungUsia } from "@/app/dashboard/pasien/utils/formatUsia";
import {
  normalizeNamaPasien,
  normalizeNamaPasienInput,
} from "@/app/dashboard/pasien/utils/normalizeNamaPasien";
import { formatPasienApiValidationError } from "@/app/dashboard/pasien/utils/pasienValidationMessages";
import { useTheme } from "@/contexts/ThemeContext";
import { useAppDialog } from "@/app/contexts/AppDialogContext";
import { cn } from "@/lib/utils";
import { UI_LAYERS } from "@/lib/ui/layers";
import { Table2 } from "lucide-react";
import { extractCalendarDateKey } from "./cells/EditableCells";
import { todayWibYmd } from "../utils/tindakanHelpers";
import { useMasterDoctors } from "@/app/hooks/useMasterData";
import {
  DoctorCombobox,
  getDoctorColorClass,
  type DoctorOption,
} from "@/components/ui/doctor-combobox";

const RM_LOOKUP_DEBOUNCE_MS = 420;
const RM_LOOKUP_MIN_LEN = 2;

const initialForm = (): Omit<Pasien, "id"> => ({
  noRM: "",
  nama: "",
  jenisKelamin: "L",
  tanggalLahir: "",
  alamat: "",
  noHP: "",
  // DB: jenis_pembiayaan "BPJS" = BPJS-PBI / PBI Kelas 3; laporan: baris PBI.
  // "NPBI" + kelas → tab Biaya "Kelas pembiayaan" NPBI - 1|2|3; laporan: BPJS NON PBI KLS *.
  jenisPembiayaan: "BPJS",
  kelasPerawatan: "Kelas 3",
  asuransi: "",
});

function normalizeRmDigits(v: string) {
  return String(v ?? "").replace(/\D/g, "");
}

function cleanNoHp(raw: string | undefined): string {
  if (!raw) return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const hasPlus = trimmed.startsWith("+");
  const digits = trimmed.replace(/\D/g, "");
  if (!digits) return "";
  return hasPlus ? `+${digits}` : digits;
}

/** Cocokkan RM meski format beda (mis. spasi vs hanya angka). */
function rmEquivalent(dbNoRm: string, typedRm: string): boolean {
  const a = String(dbNoRm ?? "").trim();
  const b = String(typedRm ?? "").trim();
  if (a === b) return true;
  const da = normalizeRmDigits(a);
  const db = normalizeRmDigits(b);
  if (da.length >= RM_LOOKUP_MIN_LEN && da === db) return true;
  return false;
}

function coerceKelasPerawatan(
  raw: string | undefined,
): Pasien["kelasPerawatan"] {
  const k = String(raw ?? "").trim();
  if (k === "Kelas 1" || k === "1") return "Kelas 1";
  if (k === "Kelas 3" || k === "3") return "Kelas 3";
  return "Kelas 2";
}

function coerceJenisPembiayaan(
  raw: string | undefined,
): Pasien["jenisPembiayaan"] {
  const v = String(raw ?? "").trim();
  if (v === "BPJS-PBI") return "BPJS";
  if (v === "BPJS" || v === "NPBI" || v === "Umum" || v === "Asuransi")
    return v;
  return "Umum";
}

function parseSimrsKelasPerawatan(
  rawKelas: string | undefined,
  rawPembiayaan?: string,
  rawCaraBayar?: string,
): Pasien["kelasPerawatan"] | null {
  const sources = [rawKelas, rawPembiayaan, rawCaraBayar]
    .map((s) => String(s ?? "").trim().toUpperCase())
    .filter(Boolean);

  for (const s of sources) {
    if (
      /\bKELAS\s*(?:1|I)\b/.test(s) ||
      /\bNPBI\s*1\b/.test(s) ||
      /\bVIP\b/.test(s) ||
      /\bUTAMA\b/.test(s)
    ) {
      return "Kelas 1";
    }
    if (/\bKELAS\s*(?:2|II)\b/.test(s) || /\bNPBI\s*2\b/.test(s)) {
      return "Kelas 2";
    }
    if (/\bKELAS\s*(?:3|III)\b/.test(s) || /\bNPBI\s*3\b/.test(s)) {
      return "Kelas 3";
    }
  }
  return null;
}

function mapSimrsBillingToForm(
  simrs: Record<string, any>,
  fallbackKelas: Pasien["kelasPerawatan"],
): {
  jenisPembiayaan?: Pasien["jenisPembiayaan"];
  kelasPerawatan?: Pasien["kelasPerawatan"];
  asuransi?: string;
} {
  const pembiayaanRaw = String(simrs.pembiayaan ?? "").trim();
  const caraBayarRaw = String(simrs.cara_bayar ?? "").trim();
  const jenisPasienRaw = String(simrs.jenis_pasien ?? "").trim();
  const kelasRaw = String(simrs.kelas_terakhir ?? "").trim();

  const combined = `${pembiayaanRaw} ${caraBayarRaw} ${jenisPasienRaw}`
    .trim()
    .toUpperCase();
  if (!combined) {
    const parsedKelas = parseSimrsKelasPerawatan(kelasRaw);
    return parsedKelas ? { kelasPerawatan: parsedKelas } : {};
  }

  const parsedKelas =
    parseSimrsKelasPerawatan(kelasRaw, pembiayaanRaw, caraBayarRaw) ||
    fallbackKelas;

  if (
    combined.includes("NON PBI") ||
    combined.includes("NPBI") ||
    combined.includes("MANDIRI") ||
    combined.includes("PPU")
  ) {
    return {
      jenisPembiayaan: "NPBI",
      kelasPerawatan: parsedKelas,
      asuransi: "",
    };
  }

  if (
    combined.includes("UMUM") ||
    combined.includes("PRIBADI")
  ) {
    return {
      jenisPembiayaan: "Umum",
      kelasPerawatan: parsedKelas,
      asuransi: "",
    };
  }

  if (
    combined.includes("JKK") ||
    combined.includes("JASA RAHARJA") ||
    combined.includes("BPJS TK") ||
    combined.includes("KETENAGAKERJAAN") ||
    combined.includes("ASURANSI") ||
    combined.includes("ADMEDIKA") ||
    combined.includes("INHEALTH") ||
    combined.includes("PIUTANG")
  ) {
    return {
      jenisPembiayaan: "Asuransi",
      kelasPerawatan: parsedKelas,
      asuransi: caraBayarRaw || pembiayaanRaw || jenisPasienRaw,
    };
  }

  if (
    combined.includes("PBI") ||
    combined.includes("JAMKESDA") ||
    combined.includes("KIS") ||
    combined.includes("JKN") ||
    combined.includes("BPJS")
  ) {
    return {
      jenisPembiayaan: "BPJS",
      kelasPerawatan: "Kelas 3",
      asuransi: "",
    };
  }

  return {};
}

function patientToFormFields(p: Pasien): Omit<Pasien, "id"> {
  const jenisPembiayaan = coerceJenisPembiayaan(p.jenisPembiayaan);
  const kelasPerawatan = coerceKelasPerawatan(p.kelasPerawatan);
  return {
    noRM: String(p.noRM ?? "").trim(),
    nama: normalizeNamaPasienInput(p.nama ?? ""),
    jenisKelamin: p.jenisKelamin === "P" ? "P" : "L",
    tanggalLahir: formatTanggalLahirFromDb(p.tanggalLahir),
    alamat: p.alamat ?? "",
    noHP: String(p.noHP ?? "").trim(),
    jenisPembiayaan,
    kelasPerawatan: jenisPembiayaan === "BPJS" ? "Kelas 3" : kelasPerawatan,
    asuransi: p.asuransi ?? "",
  };
}

function formatTanggalIndo(dateStr: string) {
  if (!dateStr) return "";
  const parts = dateStr.split("-");
  if (parts.length === 3) {
    if (parts[0].length === 4) {
      return `${parts[2]}-${parts[1]}-${parts[0]}`;
    }
  }
  return dateStr;
}

/** Status ringkas lookup No. RM (lokal + SIMRS getPasien). */
type RmLookupStatus =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "ok_local" }
  | { kind: "ok_simrs" }
  | { kind: "not_found" }
  | { kind: "disconnected"; detail: string };

function classifySimrsLookupError(message: string): RmLookupStatus {
  const lower = String(message ?? "").toLowerCase();
  if (
    lower.includes("404") ||
    lower.includes("tidak ditemukan") ||
    lower.includes("not found") ||
    lower.includes("data tidak ada")
  ) {
    return { kind: "not_found" };
  }
  if (
    lower.includes("530") ||
    lower.includes("521") ||
    lower.includes("522") ||
    lower.includes("523") ||
    lower.includes("524") ||
    lower.includes("502") ||
    lower.includes("tunnel") ||
    lower.includes("origin") ||
    lower.includes("timeout") ||
    lower.includes("abort") ||
    lower.includes("failed to fetch") ||
    lower.includes("network")
  ) {
    return { kind: "disconnected", detail: "tunnel/timeout" };
  }
  const short = String(message ?? "").replace(/\s+/g, " ").trim().slice(0, 72);
  return {
    kind: "disconnected",
    detail: short || "koneksi gagal",
  };
}

function formatDokter(dokter?: string) {
  if (!dokter) return "";
  const clean = dokter.trim();
  if (/^dr\b/i.test(clean)) return clean;
  return `dr. ${clean}`;
}

async function fetchPasienByNoRm(rm: string): Promise<Pasien | null> {
  const res = await fetch(`/api/pasien?noRm=${encodeURIComponent(rm)}`, {
    credentials: "include",
  });
  const json = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    data?: Pasien | null;
  };
  if (!json?.ok || !json.data?.id) return null;
  return json.data;
}

/** Fetch dari API SIMRS eksternal (via server proxy dengan fallback browser). */
async function fetchPasienSimrs(rm: string): Promise<any | null> {
  let proxyErrorMsg = "";

  const publicBase = (
    process.env.NEXT_PUBLIC_SIMRS_API_URL ||
    "https://simrs.inkai-jatim.org/apibdrs/apibdrs/getPasien"
  ).replace(/\/$/, "");
  const lanBase = (
    process.env.NEXT_PUBLIC_SIMRS_API_URL_LAN ||
    "http://10.250.10.107/apibdrs/apibdrs/getPasien"
  ).replace(/\/$/, "");

  const tryDirect = async (base: string): Promise<any | null> => {
    const directUrl = `${base}/${encodeURIComponent(rm)}`;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 3000);
    try {
      const directRes = await fetch(directUrl, { signal: controller.signal });
      clearTimeout(timeoutId);
      if (!directRes.ok) return null;
      const json = await directRes.json();
      if (json && json.status === "Ok" && json.data) {
        console.log(
          "%c✅ Direct Browser SIMRS Fetch Success!",
          "color: lime; font-weight: bold",
          json.data.nama,
          base.includes("10.") ? "(LAN)" : "(public)",
        );
        return json.data;
      }
      return null;
    } catch {
      clearTimeout(timeoutId);
      return null;
    }
  };

  const siirsGatewayOrigins = (() => {
    try {
      const custom = (localStorage.getItem("SIIRS_BDRS_API_URL") || "").trim();
      if (custom) {
        return [custom.replace(/\/api\/(bdrs|simrs)\/?$/i, "").replace(/\/+$/, "")];
      }
    } catch {
      // ignore storage errors
    }
    const envOrigin = (
      process.env.NEXT_PUBLIC_SIIRS_GATEWAY_URL ||
      "http://127.0.0.1:3300"
    ).replace(/\/+$/, "");
    return envOrigin === "http://127.0.0.1:3300"
      ? [envOrigin, "http://localhost:3300"]
      : [envOrigin];
  })();
  const siirsGatewayOrigin = siirsGatewayOrigins[0];

  const trySiirsGateway = async (): Promise<
    { kind: "found"; data: any } | { kind: "not_found" } | null
  > => {
    const headers: Record<string, string> = {};
    try {
      const token = (localStorage.getItem("SIIRS_GATEWAY_TOKEN") || "").trim();
      if (token) {
        headers.Authorization = `Bearer ${token}`;
        headers["X-Gateway-Token"] = token;
      }
    } catch {
      // ignore storage errors
    }

    for (const origin of siirsGatewayOrigins) {
      const gwUrl = `${origin}/api/simrs/pasien/${encodeURIComponent(rm)}?history=1&limit=5`;
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 12000);
      try {
        const res = await fetch(gwUrl, { headers, signal: controller.signal });
        clearTimeout(timeoutId);
        const body = await res.json().catch(() => null);
        if (res.ok && body?.found && body?.data) {
          const d = body.data;
          console.log(
            "%c✅ SIIRS Local Gateway Fetch Success!",
            "color: lime; font-weight: bold",
            d.nama || d.name,
            `(${origin})`,
          );
          return {
            kind: "found",
            data: {
              norm: String(d.norm || d.pasien_norm || rm).trim(),
              norm_asli: String(d.norm_asli || d.norm || rm).trim(),
              nama: String(d.nama || d.name || d.pasien_nama || "").trim(),
              jenkel: String(d.jenkel || d.jk || d.pasien_kelamin || "").trim(),
              tgl_lhr: String(
                d.tgl_lhr || d.tglLahirIso || d.tglLahir || d.pasien_tanggallahir || "",
              ).trim(),
              alamat: String(d.alamat || d.alamatLengkap || d.pasien_alamat || "").trim(),
              kota: String(d.kota || "").trim(),
              alamat_lengkap: String(d.alamat_lengkap || d.alamatLengkap || "").trim(),
              no_hp: String(d.no_hp || d.pasien_nohp || "").trim(),
              no_telp: String(d.no_telp || d.pasien_notelp || "").trim(),
              noTelp: String(d.noTelp || d.no_hp || d.no_telp || "").trim(),
              jenis_pasien: String(d.jenis_pasien || "").trim(),
              cara_bayar: String(d.cara_bayar || "").trim(),
              pembiayaan: String(d.pembiayaan || "").trim(),
              kelas_terakhir: String(d.kelas_terakhir || "").trim(),
              dpjp: String(d.dpjp || "").trim(),
              source: String(d.source || body.source || "").trim(),
            },
          };
        }
        if (res.status === 404 && body && body.found === false && !body.error) {
          return { kind: "not_found" };
        }
      } catch (gwErr) {
        clearTimeout(timeoutId);
        console.warn(`SIIRS Gateway (${origin}) gagal:`, gwErr);
      }
    }
    return null;
  };

  const isSimrsIncomplete = (d: any): boolean => {
    if (!d) return true;
    const hasHp = Boolean(String(d.no_hp || d.no_telp || d.noTelp || "").trim());
    const hasBilling = Boolean(
      String(d.pembiayaan || d.cara_bayar || d.jenis_pasien || "").trim(),
    );
    const hasKelas = Boolean(String(d.kelas_terakhir || "").trim());
    return !hasHp || !hasBilling || !hasKelas;
  };

  try {
    // 0) Prioritas pertama (sama seperti SIIRS): Local Bridge / Gateway di 127.0.0.1:3300
    const fromSiirsGw = await trySiirsGateway();
    if (fromSiirsGw?.kind === "found") {
      if (!isSimrsIncomplete(fromSiirsGw.data)) {
        return fromSiirsGw.data;
      }
      // Jika data dari gateway masih belum lengkap (mis. fallback BDRS), lengkapi via server SIMRS History (10.255.200.252)
      try {
        const enrichRes = await fetch(
          `/api/pasien/simrs?noRm=${encodeURIComponent(rm)}`,
        );
        if (enrichRes.ok) {
          const enrichJson = (await enrichRes.json().catch(() => null)) as {
            ok?: boolean;
            status?: string;
            data?: any;
          } | null;
          if (enrichJson?.ok && enrichJson?.status === "Ok" && enrichJson.data) {
            return { ...fromSiirsGw.data, ...enrichJson.data };
          }
        }
      } catch {
        // Tetap gunakan data dasar dari gateway
      }
      return fromSiirsGw.data;
    }
    if (fromSiirsGw?.kind === "not_found") return null;

    const res = await fetch(
      `/api/pasien/simrs?noRm=${encodeURIComponent(rm)}`,
    );
    if (!res.ok) {
      const errJson = (await res.json().catch(() => ({}))) as {
        error?: string;
        upstreamStatus?: number;
      };
      proxyErrorMsg = errJson.error || `HTTP ${res.status}`;
      throw new Error(proxyErrorMsg);
    }
    const json = (await res.json()) as {
      ok?: boolean;
      status?: string;
      data?: any;
    };
    if (json?.ok && json?.status === "Ok" && json.data) return json.data;
  } catch (e: any) {
    console.warn(
      "Proxy SIMRS Fetch failed or timed out, trying direct browser fetch fallback:",
      e,
    );
    proxyErrorMsg = e.message || String(e);

    // 1) HTTPS publik (tunnel) dari browser
    const fromPublic = await tryDirect(publicBase);
    if (fromPublic) return fromPublic;

    // 2) HTTP LAN — hanya berguna di PC jaringan RS (+ insecure content jika page HTTPS)
    if (lanBase !== publicBase) {
      const fromLan = await tryDirect(lanBase);
      if (fromLan) return fromLan;
    }

    const lower = proxyErrorMsg.toLowerCase();
    const isTunnelHint =
      lower.includes("530") ||
      lower.includes("521") ||
      lower.includes("522") ||
      lower.includes("523") ||
      lower.includes("tunnel") ||
      lower.includes("origin");
    const isTimeout =
      lower.includes("timeout") ||
      lower.includes("504") ||
      lower.includes("gateway timeout");

    if (isTunnelHint || isTimeout) {
      throw new Error(
        (isTunnelHint
          ? "Gateway API SIMRS belum aktif atau tunnel putus.\n\n"
          : "Koneksi ke SIMRS timeout.\n\n") +
          "Solusi (sama seperti SIIRS):\n" +
          `1. Jalankan JALANKAN_SIIRS.bat di PC jaringan RS agar Local Bridge (${siirsGatewayOrigin}) aktif.\n` +
          "2. Atau perbaiki Cloudflare Tunnel → http://10.250.10.107 (docs/simrs-tunnel.md).",
      );
    }

    throw new Error(proxyErrorMsg);
  }
  return null;
}

export default function TambahPasienQuickModal({
  open,
  onClose,
  onSaved,
  defaultTanggal,
  entryPoint = "toolbar",
  cathlabRuanganOptions = [],
  onRevealTindakanInTable,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: (
    patient: Pasien,
    opts?: { tanggal?: string; ruangan?: string; dokter?: string },
  ) => Promise<void> | void;
  /** Tanggal tindakan/jadwal default (yyyy-MM-dd). */
  defaultTanggal?: string;
  /** Dari toolbar = draft tabel tindakan; dari jadwal = Jadwal Cath Lab. */
  entryPoint?: "toolbar" | "jadwal";
  /** Label ruangan Cathlab dari master (untuk picker Jadwal). */
  cathlabRuanganOptions?: string[];
  /** Fokus baris riwayat di tabel utama (filter tanggal + cari RM). */
  onRevealTindakanInTable?: (
    row: Record<string, unknown>,
    opts?: { silent?: boolean },
  ) => Promise<void> | void;
}) {
  const { theme } = useTheme();
  const isDark = theme === "dark";
  const { confirm } = useAppDialog();

  const [formData, setFormData] = useState<Omit<Pasien, "id">>(initialForm);
  const [tanggalTindakan, setTanggalTindakan] = useState(() =>
    extractCalendarDateKey(String(defaultTanggal ?? "").trim()) ||
    todayWibYmd(),
  );
  const [tanggalDraft, setTanggalDraft] = useState(tanggalTindakan);
  const [matchedPatient, setMatchedPatient] = useState<Pasien | null>(null);
  const [simrsMatched, setSimrsMatched] = useState(false);
  const [rmChecking, setRmChecking] = useState(false);
  const [rmLookupStatus, setRmLookupStatus] = useState<RmLookupStatus>({
    kind: "idle",
  });
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [riwayatTindakan, setRiwayatTindakan] = useState<any[]>([]);
  const [selectedRuangan, setSelectedRuangan] = useState("");
  const [selectedDokter, setSelectedDokter] = useState("");

  const { doctors, isLoading: doctorsLoading } = useMasterDoctors();
  const doctorOptions = useMemo<DoctorOption[]>(
    () =>
      (doctors as any[]).map((r) => ({
        id: String(r.id),
        nama_dokter: String(r.nama_dokter ?? r.nama ?? ""),
        spesialis: r.spesialis ?? null,
        aktif: r.aktif !== false && r.status !== false,
      })),
    [doctors],
  );

  const showRuanganPicker =
    entryPoint === "jadwal" && cathlabRuanganOptions.length > 1;

  const savedOpts = useCallback(
    (tanggal: string) => {
      const opts: { tanggal: string; ruangan?: string; dokter?: string } = {
        tanggal,
      };
      if (entryPoint === "jadwal") {
        const ruangan =
          selectedRuangan.trim() ||
          cathlabRuanganOptions[0]?.trim() ||
          "";
        if (ruangan) opts.ruangan = ruangan;
      }
      const dok = selectedDokter.trim();
      if (dok) opts.dokter = dok;
      return opts;
    },
    [cathlabRuanganOptions, entryPoint, selectedRuangan, selectedDokter],
  );

  const noRmInputRef = useRef<HTMLInputElement>(null);
  const rmInputRef = useRef("");
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastOpenRef = useRef(false);

  // Reset form HANYA saat modal baru dibuka (transisi false -> true)
  useEffect(() => {
    if (open && !lastOpenRef.current) {
      setFormData(initialForm());
      const t =
        extractCalendarDateKey(String(defaultTanggal ?? "").trim()) ||
        todayWibYmd();
      setTanggalTindakan(t);
      setTanggalDraft(t);
      setMatchedPatient(null);
      setSimrsMatched(false);
      setError("");
      setRmChecking(false);
      setRmLookupStatus({ kind: "idle" });
      setLoading(false);
      setRiwayatTindakan([]);
      rmInputRef.current = "";
      if (entryPoint === "jadwal" && cathlabRuanganOptions.length > 0) {
        setSelectedRuangan(cathlabRuanganOptions[0] ?? "");
      } else {
        setSelectedRuangan("");
      }
      setSelectedDokter("");
      // Autofokus kursor ke input No. RM
      setTimeout(() => {
        noRmInputRef.current?.focus();
      }, 100);
    }
    lastOpenRef.current = open;
  }, [open, defaultTanggal, entryPoint, cathlabRuanganOptions]);

  const commitTanggalDraft = useCallback(() => {
    const parsed =
      extractCalendarDateKey(tanggalDraft.trim()) ||
      extractCalendarDateKey(tanggalDraft.trim().replace(/\s+/g, "-"));
    if (!parsed) {
      setError("Format tanggal tindakan tidak valid. Contoh: 26-Aug-2026 atau 26/08/2026");
      setTanggalDraft(tanggalTindakan);
      return false;
    }
    setTanggalTindakan(parsed);
    setTanggalDraft(parsed);
    setError((e) =>
      e.startsWith("Format tanggal") ? "" : e,
    );
    return true;
  }, [tanggalDraft, tanggalTindakan]);

  const umurTeks = useMemo(() => {
    const t = formatTanggalLahirFromDb(formData.tanggalLahir?.trim() ?? "");
    if (!t || !/^\d{4}-\d{2}-\d{2}$/.test(t)) return "—";
    return hitungUsia(t).teks;
  }, [formData.tanggalLahir]);

  useEffect(() => {
    if (!open) {
      if (debounceRef.current) {
        clearTimeout(debounceRef.current);
        debounceRef.current = null;
      }
      return;
    }

    const rmTyped = formData.noRM.trim();
    
    // Log untuk debug di console browser (F12)
    console.log("RM Typed:", rmTyped, "Length:", rmTyped.length);

    if (rmTyped.length < 1) {
      // Turunkan ke 1 agar lebih responsif
      setMatchedPatient(null);
      setSimrsMatched(false);
      setRmChecking(false);
      setRmLookupStatus({ kind: "idle" });
      setRiwayatTindakan([]);
      return;
    }

    if (debounceRef.current) clearTimeout(debounceRef.current);

    setRmChecking(true);
    setRmLookupStatus({ kind: "checking" });
    setRiwayatTindakan([]);
    debounceRef.current = setTimeout(() => {
      const lookupRm = formData.noRM.trim();
      if (!lookupRm) {
        setRmChecking(false);
        setRmLookupStatus({ kind: "idle" });
        return;
      }

      console.log("%c🔍 SIMRS/Lokal Lookup Start:", "color: cyan; font-weight: bold", lookupRm);

      void (async () => {
        try {
          // 1. Cek Lokal
          const found = await fetchPasienByNoRm(lookupRm);

          // Pastikan modal masih terbuka dan RM masih sama
          if (!open) return;

          if (found && rmEquivalent(found.noRM, lookupRm)) {
            console.log("%c✅ Found Local:", "color: green", found.nama);
            setMatchedPatient(found);
            setSimrsMatched(false);
            setRmLookupStatus({ kind: "ok_local" });
            const fields = patientToFormFields(found);
            setFormData((prev) => {
              // Hanya update jika RM masih sama untuk menghindari race condition
              if (prev.noRM.trim() === lookupRm) {
                return { ...fields, noRM: prev.noRM };
              }
              return prev;
            });

            // Ambil riwayat tindakan dari lokal
            try {
              const resHistory = await fetch(`/api/tindakan?search=${encodeURIComponent(lookupRm)}`);
              if (resHistory.ok) {
                const jsonHistory = await resHistory.json();
                if (jsonHistory && jsonHistory.ok && Array.isArray(jsonHistory.data)) {
                  const filtered = jsonHistory.data.filter((t: any) => rmEquivalent(t.no_rm || t.noRM || "", lookupRm));
                  setRiwayatTindakan(filtered);
                }
              }
            } catch (historyErr) {
              console.error("Gagal mengambil riwayat tindakan:", historyErr);
            }
          } else {
            // 2. Cek SIMRS
            console.log("%c📡 Checking SIMRS...", "color: orange");
            try {
              const simrs = await fetchPasienSimrs(lookupRm);
              if (!open) return;

              if (simrs && (rmEquivalent(simrs.norm, lookupRm) || rmEquivalent(simrs.norm_asli, lookupRm))) {
                console.log("%c✅ Found SIMRS:", "color: lime", simrs.nama);
                setMatchedPatient(null);
                setSimrsMatched(true);
                setRmLookupStatus({ kind: "ok_simrs" });
                const alamatJoined = [simrs.alamat, simrs.kota].filter(Boolean).join(", ");
                const alamatFull = String(simrs.alamat_lengkap || "").trim() || alamatJoined;
                const noHpSimrs = cleanNoHp(simrs.no_hp || simrs.no_telp || simrs.noTelp);

                setFormData((prev) => {
                  if (prev.noRM.trim() === lookupRm) {
                    const billing = mapSimrsBillingToForm(simrs, prev.kelasPerawatan);
                    return {
                      ...prev,
                      nama: normalizeNamaPasienInput(simrs.nama || ""),
                      jenisKelamin: String(simrs.jenkel).toUpperCase().startsWith("P") ? "P" : "L",
                      tanggalLahir: formatTanggalLahirFromDb(simrs.tgl_lhr || ""),
                      alamat: alamatFull || prev.alamat,
                      noHP: noHpSimrs || prev.noHP,
                      jenisPembiayaan: billing.jenisPembiayaan ?? prev.jenisPembiayaan,
                      kelasPerawatan: billing.kelasPerawatan ?? prev.kelasPerawatan,
                      asuransi:
                        billing.asuransi !== undefined ? billing.asuransi : prev.asuransi,
                    };
                  }
                  return prev;
                });
              } else {
                console.log("%c❌ Not found in SIMRS", "color: red");
                setMatchedPatient(null);
                setSimrsMatched(false);
                setRmLookupStatus({ kind: "not_found" });
              }
            } catch (simrsErr: any) {
              console.warn("SIMRS Lookup Error:", simrsErr?.message || simrsErr);
              const status = classifySimrsLookupError(simrsErr?.message || String(simrsErr));
              setRmLookupStatus(status);
              if (formData.noRM.trim() === lookupRm) {
                setError(`SIMRS: ${simrsErr.message}`);
              }
            }
          }
        } catch (err: any) {
          console.error("Lookup Error:", err);
          setRmLookupStatus(
            classifySimrsLookupError(err?.message || String(err)),
          );
        } finally {
          setRmChecking(false);
        }
      })();
    }, 450);

    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [open, formData.noRM]);

  const handleChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
      setError("");
      const { name, value } = e.target;

      if (name === "noRM") {
        rmInputRef.current = value;
      }

      setFormData((p) => {
        const nextVal =
          name === "jenisKelamin"
            ? (value as "L" | "P")
            : name === "tanggalLahir"
              ? value
              : name === "nama"
                ? normalizeNamaPasienInput(value)
                : value;

        if (name === "jenisPembiayaan" && nextVal === "BPJS") {
          return {
            ...p,
            jenisPembiayaan: nextVal,
            kelasPerawatan: "Kelas 3",
          } as Omit<Pasien, "id">;
        }

        if (name === "kelasPerawatan" && p.jenisPembiayaan === "BPJS") {
          return { ...p, kelasPerawatan: "Kelas 3" };
        }

        return { ...p, [name]: nextVal } as Omit<Pasien, "id">;
      });
    },
    [],
  );

  const handleTanggalLahirBlur = useCallback(() => {
    setFormData((p) => ({
      ...p,
      tanggalLahir: formatTanggalLahirFromDb(p.tanggalLahir.trim()),
    }));
  }, []);

  const handleSubmit = async () => {
    const namaFinal = normalizeNamaPasien(formData.nama);
    const noHpClean = cleanNoHp(formData.noHP);
    const alamatClean = (formData.alamat ?? "").trim();

    if (!formData.noRM.trim() || !namaFinal) {
      setError("No. RM dan Nama wajib diisi");
      return;
    }
    if (!alamatClean) {
      setError("Alamat pasien wajib diisi");
      return;
    }
    if (formData.jenisPembiayaan === "Asuransi" && !formData.asuransi?.trim()) {
      setError("Untuk jenis pembiayaan Asuransi, nama asuransi penjamin wajib diisi.");
      return;
    }

    const tanggalParsed =
      extractCalendarDateKey(tanggalDraft.trim()) ||
      extractCalendarDateKey(tanggalDraft.trim().replace(/\s+/g, "-"));
    if (!tanggalParsed) {
      setError(
        "Format tanggal tindakan tidak valid. Contoh: 26-Aug-2026 atau 26/08/2026",
      );
      return;
    }
    setTanggalTindakan(tanggalParsed);
    setTanggalDraft(tanggalParsed);

    setLoading(true);
    setError("");
    try {
      let existing = matchedPatient;
      const rmNow = formData.noRM.trim();
      if (!existing || !rmEquivalent(existing.noRM, rmNow)) {
        const hit = await fetchPasienByNoRm(rmNow);
        if (hit && rmEquivalent(hit.noRM, rmNow)) existing = hit;
        else existing = null;
      }

      if (existing) {
        const tanggalLahirIso = formatTanggalLahirFromDb(
          formData.tanggalLahir.trim(),
        );
        const updatePayload = {
          ...formData,
          nama: namaFinal,
          tanggalLahir: tanggalLahirIso,
          alamat: alamatClean,
          noHP: noHpClean,
          noRM: rmNow,
        };

        const parsedUpdate = pasienSchema.safeParse(updatePayload);
        if (!parsedUpdate.success) {
          setError(
            formatPasienApiValidationError({
              error: parsedUpdate.error.flatten(),
            }),
          );
          return;
        }

        const putRes = await fetch(
          `/api/pasien/${encodeURIComponent(existing.id)}/edit`,
          {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            credentials: "include",
            body: JSON.stringify(parsedUpdate.data),
          },
        );
        const putJson = (await putRes.json().catch(() => ({}))) as {
          ok?: boolean;
          data?: Pasien;
          error?: unknown;
          message?: string;
        };
        if (!putRes.ok || !putJson?.ok || !putJson.data) {
          throw new Error(formatPasienApiValidationError(putJson));
        }

        onClose();
        await onSaved(putJson.data, savedOpts(tanggalParsed));
        return;
      }

      const tanggalLahirIso = formatTanggalLahirFromDb(
        formData.tanggalLahir.trim(),
      );
      const payload = {
        ...formData,
        nama: namaFinal,
        tanggalLahir: tanggalLahirIso,
        alamat: alamatClean,
        noHP: noHpClean,
      };

      const parsedLocal = pasienSchema.safeParse(payload);
      if (!parsedLocal.success) {
        setError(
          formatPasienApiValidationError({
            error: parsedLocal.error.flatten(),
          }),
        );
        return;
      }

      const res = await fetch("/api/pasien/add", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(payload),
      });
      const json = (await res.json().catch(() => ({}))) as any;
      if (!res.ok || !json?.ok) {
        throw new Error(formatPasienApiValidationError(json));
      }

      const patient = json.data as Pasien;
      onClose();
      await onSaved(patient, savedOpts(tanggalParsed));
    } catch (err: any) {
      setError(err?.message || "Terjadi kesalahan saat menyimpan data");
    } finally {
      setLoading(false);
    }
  };

  const primaryLabel = matchedPatient ? "Tambah kasus tindakan" : "💾 Simpan";
  const primaryLoadingLabel = matchedPatient
    ? "Memperbarui master & menambah kasus…"
    : "⏳ Menyimpan…";

  const isDirty = useMemo(() => {
    const initial = initialForm();
    return (
      formData.noRM !== initial.noRM ||
      formData.nama !== initial.nama ||
      formData.alamat !== initial.alamat ||
      formData.noHP !== initial.noHP ||
      formData.asuransi !== initial.asuransi ||
      Boolean(selectedDokter.trim())
    );
  }, [formData, selectedDokter]);

  const handleClose = async () => {
    if (isDirty) {
      const confirmClose = await confirm({
        title: "Batalkan Pengisian?",
        message: "Data yang Anda masukkan belum disimpan. Tetap keluar?",
        confirmLabel: "Ya, Keluar",
        cancelLabel: "Lanjutkan Mengisi",
        danger: true,
      });
      if (!confirmClose) return;
    }
    onClose();
  };

  return (
    <DialogPrimitive.Root
      open={open}
      onOpenChange={(v) => {
        if (!v) handleClose();
      }}
      modal={true}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-[100000] bg-black/20 backdrop-blur-sm transition-opacity animate-in fade-in duration-300" />
        <DialogPrimitive.Content
          className={cn(
            "fixed left-[50%] top-[50%] translate-x-[-50%] translate-y-[-50%] z-[100001] outline-none",
            "p-0 border-none bg-transparent shadow-none max-w-[min(44rem,96vw)] w-full",
          )}
          onPointerDownOutside={(e) => {
            const target = e.target as HTMLElement | null;
            if (target?.closest?.('[data-doctor-combobox-portal="true"]')) {
              e.preventDefault();
              return;
            }
            if (isDirty) e.preventDefault();
          }}
          onInteractOutside={(e) => {
            const target = e.target as HTMLElement | null;
            if (target?.closest?.('[data-doctor-combobox-portal="true"]')) {
              e.preventDefault();
            }
          }}
          onEscapeKeyDown={(e) => {
            if (isDirty) e.preventDefault();
          }}
        >
          <div
            className={cn(
              "animate-in fade-in zoom-in-95 duration-200 rounded-xl border p-3.5 sm:p-5",
              "max-h-[92vh] overflow-y-auto",
              isDark
                ? "border-cyan-500/45 bg-slate-950 text-white shadow-2xl shadow-cyan-900/50"
                : "border-cyan-500/35 bg-white text-slate-800 shadow-2xl shadow-cyan-900/20",
            )}
          >
            <form onSubmit={(e) => { e.preventDefault(); void handleSubmit(); }}>
              <DialogPrimitive.Title
              className={cn(
                "mb-0.5 text-center text-base font-semibold sm:text-xl",
                isDark ? "text-cyan-100" : "text-cyan-900",
              )}
            >
              ➕ Tambah Pasien
            </DialogPrimitive.Title>
            <p
              className={cn(
                "mb-2.5 text-center text-[11px] font-medium sm:text-xs",
                isDark ? "text-white/90" : "text-slate-600",
              )}
            >
              {entryPoint === "jadwal"
                ? "Baris baru akan masuk Jadwal Cath Lab (dan tabel tindakan pada tanggal yang sama)."
                : "Baris baru akan masuk tabel tindakan (tidak masuk Jadwal Cath Lab)."}
            </p>
            <DialogPrimitive.Description className="sr-only">
              Lengkapi data pasien untuk menambahkan ke master dan kasus
              tindakan baru.
            </DialogPrimitive.Description>

            {matchedPatient ? (
              <div
                className={cn(
                  "text-xs mb-2.5 rounded-lg border px-3 py-1.5 leading-relaxed space-y-1",
                  isDark
                    ? "text-white border-amber-400/65 bg-amber-950/60"
                    : "text-amber-950 border-amber-400/45 bg-amber-50",
                )}
                role="status"
              >
                <div>
                  No. RM ini sudah ada di master pasien
                  {riwayatTindakan.length === 0 && " — formulir diisi otomatis."}
                </div>

                {riwayatTindakan.length > 0 && (
                  <div className="mt-1 border-t border-amber-400/30 pt-1">
                    <p className="font-medium mb-0.5">- Pernah dilakukan:</p>
                    <p
                      className={cn(
                        "mb-1 text-[10px] leading-snug",
                        isDark ? "text-white/90" : "text-amber-900/85",
                      )}
                    >
                      Baris sudah ada di database. Jika tidak terlihat di tabel,
                      gunakan tombol di bawah.
                    </p>
                    <ol className="list-decimal pl-4 space-y-1">
                      {riwayatTindakan.map((t, i) => (
                        <li
                          key={t.id || i}
                          className="flex items-center justify-between gap-2"
                        >
                          <span className="min-w-0 flex-1">
                            <span className="font-semibold">
                              {t.tindakan || "Tindakan"}
                            </span>{" "}
                            {t.tanggal ? formatTanggalIndo(t.tanggal) : ""}{" "}
                            {t.dokter ? formatDokter(t.dokter) : ""}
                          </span>
                          {typeof onRevealTindakanInTable === "function" ? (
                            <button
                              type="button"
                              title="Tampilkan di tabel tindakan"
                              onClick={() => {
                                onClose();
                                void onRevealTindakanInTable(t);
                              }}
                              className={cn(
                                "inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold",
                                isDark
                                  ? "text-white hover:bg-cyan-500/20"
                                  : "text-cyan-800 hover:bg-cyan-100",
                              )}
                            >
                              <Table2 size={12} aria-hidden />
                              <span className="sr-only sm:not-sr-only">
                                Tabel
                              </span>
                            </button>
                          ) : null}
                        </li>
                      ))}
                    </ol>
                  </div>
                )}
              </div>
            ) : null}

          {simrsMatched ? (
            <p
              className={cn(
                "text-[11px] mb-2.5 rounded-lg border px-3 py-1.5 leading-relaxed sm:text-xs",
                isDark
                  ? "text-white border-cyan-400/65 bg-cyan-950/60"
                  : "text-cyan-950 border-cyan-400/45 bg-cyan-50",
              )}
              role="status"
            >
              Data ditemukan di <span className="font-bold">SIMRS</span> —
              formulir diisi otomatis. Silakan lengkapi data (misal No. HP)
              sebelum menyimpan ke master pasien lokal.
            </p>
          ) : null}

            <div className="grid grid-cols-1 gap-x-3 gap-y-2 sm:grid-cols-2 sm:gap-x-4 sm:gap-y-2.5">
              <div className="col-span-1">
                <label
                  className={cn(
                    "mb-0.5 block text-[11px] font-semibold sm:text-xs",
                    isDark ? "text-white" : "text-slate-700",
                  )}
                >
                  Tanggal tindakan
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    name="tanggalTindakan"
                    value={tanggalDraft}
                    placeholder="26-Aug-2026 atau 26/08/2026"
                    autoComplete="off"
                    onChange={(e) => setTanggalDraft(e.target.value)}
                    onPaste={(e) => {
                      const text = e.clipboardData.getData("text");
                      if (!text) return;
                      e.preventDefault();
                      const parsed =
                        extractCalendarDateKey(text.trim()) ||
                        extractCalendarDateKey(
                          text.trim().replace(/\s+/g, "-"),
                        );
                      if (parsed) {
                        setTanggalDraft(parsed);
                        setTanggalTindakan(parsed);
                        setError((err) =>
                          err.startsWith("Format tanggal") ? "" : err,
                        );
                      } else {
                        setTanggalDraft(text.trim());
                      }
                    }}
                    onBlur={() => {
                      void commitTanggalDraft();
                    }}
                    className={cn(
                      "h-8 sm:h-8.5 w-full min-w-0 flex-1 rounded-md border px-2.5 text-xs font-semibold outline-none focus:ring-2",
                      isDark
                        ? "border-cyan-700/50 bg-black/40 text-white placeholder:text-white/60 focus:ring-cyan-400/30"
                        : "border-slate-300 bg-white text-slate-900 placeholder:text-slate-400 focus:ring-cyan-500/35",
                    )}
                  />
                  <input
                    type="date"
                    value={tanggalTindakan}
                    title="Pilih dari kalender"
                    onChange={(e) => {
                      const v = e.target.value;
                      if (!v) return;
                      setTanggalTindakan(v);
                      setTanggalDraft(v);
                    }}
                    className={cn(
                      "h-8 sm:h-8.5 w-[7rem] shrink-0 rounded-md border px-1 text-xs outline-none focus:ring-2",
                      isDark
                        ? "border-cyan-700/50 bg-black/40 text-white [color-scheme:dark] focus:ring-cyan-400/30"
                        : "border-slate-300 bg-white text-slate-900 [color-scheme:light] focus:ring-cyan-500/35",
                    )}
                  />
                </div>
              </div>

              {showRuanganPicker ? (
                <div className="col-span-1">
                  <label
                    className={cn(
                      "mb-0.5 block text-[11px] font-semibold sm:text-xs",
                      isDark ? "text-white" : "text-slate-700",
                    )}
                  >
                    Ruangan Cath Lab
                  </label>
                  <select
                    value={selectedRuangan}
                    onChange={(e) => setSelectedRuangan(e.target.value)}
                    className={cn(
                      "h-8 sm:h-8.5 w-full rounded-md border px-2.5 text-xs font-semibold outline-none focus:ring-2",
                      isDark
                        ? "border-cyan-700/50 bg-black/40 text-white focus:ring-cyan-400/30"
                        : "border-slate-300 bg-white text-slate-900 focus:ring-cyan-500/35",
                    )}
                  >
                    {cathlabRuanganOptions.map((label) => (
                      <option key={label} value={label}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}

              <div className={cn(showRuanganPicker ? "col-span-1 sm:col-span-2" : "col-span-1")}>
                <label
                  className={cn(
                    "mb-0.5 block text-[11px] font-semibold sm:text-xs",
                    isDark ? "text-white" : "text-cyan-900",
                  )}
                >
                  Dokter Operator (Opsional)
                </label>
                <DoctorCombobox
                  value={selectedDokter}
                  onChange={setSelectedDokter}
                  options={doctorOptions}
                  loading={doctorsLoading}
                  placeholder="Pilih atau cari dokter operator..."
                  listboxId="quick-pasien-doctor-listbox"
                  className="w-full"
                  inputClassName={cn(
                    "h-8 sm:h-8.5 w-full rounded-md border px-2.5 text-xs font-semibold outline-none focus:ring-2",
                    isDark
                      ? "border-cyan-700/50 bg-black/40 text-white placeholder:text-white/60 focus:ring-cyan-400/30"
                      : "border-slate-300 bg-white text-slate-900 placeholder:text-slate-400 focus:ring-cyan-500/35",
                    selectedDokter && getDoctorColorClass(selectedDokter, isDark ? "auto" : "light"),
                  )}
                />
              </div>

              <div>
                <InputField
                  label="No. RM"
                  name="noRM"
                  value={formData.noRM}
                  onChange={handleChange}
                  required
                  isDark={isDark}
                  autoComplete="off"
                  inputRef={noRmInputRef}
                />
                {rmLookupStatus.kind !== "idle" ? (
                  <p
                    className={cn(
                      "mt-0.5 flex items-center gap-1.5 text-[10px] font-semibold leading-tight",
                      rmLookupStatus.kind === "checking" && "animate-pulse",
                      rmLookupStatus.kind === "checking" &&
                        (isDark ? "text-white" : "text-cyan-800"),
                      rmLookupStatus.kind === "ok_local" &&
                        (isDark ? "text-emerald-300" : "text-emerald-800"),
                      rmLookupStatus.kind === "ok_simrs" &&
                        (isDark ? "text-cyan-200" : "text-cyan-800"),
                      rmLookupStatus.kind === "not_found" &&
                        (isDark ? "text-amber-200" : "text-amber-900"),
                      rmLookupStatus.kind === "disconnected" &&
                        (isDark ? "text-red-300" : "text-red-800"),
                    )}
                    role="status"
                    aria-live="polite"
                  >
                    <span
                      className={cn(
                        "h-1.5 w-1.5 shrink-0 rounded-full",
                        rmLookupStatus.kind === "checking" &&
                          "bg-cyan-400 shadow-[0_0_6px_cyan]",
                        rmLookupStatus.kind === "ok_local" &&
                          "bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.8)]",
                        rmLookupStatus.kind === "ok_simrs" &&
                          "bg-cyan-400 shadow-[0_0_6px_cyan]",
                        rmLookupStatus.kind === "not_found" &&
                          "bg-amber-400 shadow-[0_0_6px_rgba(251,191,36,0.8)]",
                        rmLookupStatus.kind === "disconnected" &&
                          "bg-red-400 shadow-[0_0_6px_rgba(248,113,113,0.8)]",
                      )}
                    />
                    <span className="truncate">
                      {rmLookupStatus.kind === "checking" &&
                        "Mengecek SIMRS & lokal…"}
                      {rmLookupStatus.kind === "ok_local" &&
                        "Sukses — data dari master lokal"}
                      {rmLookupStatus.kind === "ok_simrs" &&
                        "Sukses — data dari SIMRS"}
                      {rmLookupStatus.kind === "not_found" &&
                        "SIMRS: data pasien tidak ditemukan (404)"}
                      {rmLookupStatus.kind === "disconnected" &&
                        (rmLookupStatus.detail === "tunnel/timeout"
                          ? "SIMRS terputus (tunnel/timeout)"
                          : `SIMRS terputus — ${rmLookupStatus.detail}`)}
                    </span>
                  </p>
                ) : null}
              </div>

              <InputField
                label="Nama"
                name="nama"
                value={formData.nama}
                onChange={handleChange}
                required
                isDark={isDark}
                autoComplete="name"
              />

              <div className="col-span-1 sm:col-span-2 grid grid-cols-3 gap-2 sm:gap-3">
                <div>
                  <label
                    className={cn(
                      "mb-0.5 block text-[11px] font-semibold sm:text-xs",
                      isDark ? "text-white" : "text-cyan-900",
                    )}
                  >
                    Jenis Kelamin
                  </label>
                  <select
                    name="jenisKelamin"
                    value={formData.jenisKelamin}
                    onChange={handleChange}
                    className={cn(
                      "h-8 sm:h-8.5 w-full rounded-md border px-2.5 text-xs font-semibold outline-none focus:ring-2",
                      isDark
                        ? "border-cyan-700/50 bg-black/40 text-white focus:ring-cyan-400/30 [color-scheme:dark]"
                        : "border-slate-300 bg-white text-slate-900 focus:ring-cyan-500/35 [color-scheme:light]",
                    )}
                  >
                    <option value="L">Laki-laki</option>
                    <option value="P">Perempuan</option>
                  </select>
                </div>

                <InputField
                  label="Tanggal Lahir"
                  name="tanggalLahir"
                  type="text"
                  placeholder="1967-06-30 atau 30-06-1967"
                  value={formData.tanggalLahir}
                  onChange={handleChange}
                  onBlur={handleTanggalLahirBlur}
                  required
                  isDark={isDark}
                />

                <div>
                  <label
                    className={cn(
                      "mb-0.5 block text-[11px] font-semibold sm:text-xs",
                      isDark ? "text-white" : "text-cyan-900",
                    )}
                  >
                    Umur
                  </label>
                  <input
                    readOnly
                    tabIndex={-1}
                    value={umurTeks}
                    className={cn(
                      "h-8 sm:h-8.5 w-full cursor-default rounded-md border px-2.5 text-xs font-semibold",
                      isDark
                        ? "border-cyan-700/30 bg-black/20 text-cyan-200"
                        : "border-slate-300 bg-slate-100 text-slate-700",
                    )}
                    aria-live="polite"
                  />
                </div>
              </div>

              <InputField
                label="Alamat"
                name="alamat"
                value={formData.alamat}
                onChange={handleChange}
                placeholder="Alamat domisili pasien"
                required
                isDark={isDark}
                autoComplete="street-address"
              />
              <InputField
                label="No. HP"
                name="noHP"
                value={formData.noHP}
                onChange={handleChange}
                placeholder="08xxxxxxxxxx (opsional)"
                isDark={isDark}
                autoComplete="tel"
              />

              <div>
                <label
                  className={cn(
                    "mb-0.5 block text-[11px] font-semibold sm:text-xs",
                    isDark ? "text-white" : "text-cyan-900",
                  )}
                >
                  Jenis Pembiayaan
                </label>
                <select
                  name="jenisPembiayaan"
                  value={formData.jenisPembiayaan}
                  onChange={handleChange}
                  className={cn(
                    "h-8 sm:h-8.5 w-full rounded-md border px-2.5 text-xs font-semibold outline-none focus:ring-2",
                    isDark
                      ? "border-cyan-700/50 bg-black/40 text-white focus:ring-cyan-400/30 [color-scheme:dark]"
                      : "border-slate-300 bg-white text-slate-900 focus:ring-cyan-500/35 [color-scheme:light]",
                  )}
                >
                  <option value="BPJS">BPJS-PBI</option>
                  <option value="NPBI">NPBI</option>
                  <option value="Umum">Umum</option>
                  <option value="Asuransi">Asuransi</option>
                </select>
                {formData.jenisPembiayaan === "BPJS" && (
                  <p
                    className={cn(
                      "mt-0.5 text-[10px] leading-tight",
                      isDark ? "text-white/85" : "text-slate-600",
                    )}
                  >
                    Disimpan sebagai <span className="font-semibold text-cyan-400 dark:text-cyan-300">PBI Kelas 3</span> (laporan PBI).
                  </p>
                )}
                {formData.jenisPembiayaan === "NPBI" && (
                  <p
                    className={cn(
                      "mt-0.5 text-[10px] leading-tight",
                      isDark ? "text-white/85" : "text-slate-600",
                    )}
                  >
                    Kolom <span className="font-semibold text-cyan-400 dark:text-cyan-300">Kelas pembiayaan</span> (NPBI - 1/2/3).
                  </p>
                )}
              </div>

              <div>
                <label
                  className={cn(
                    "mb-0.5 block text-[11px] font-semibold sm:text-xs",
                    isDark ? "text-white" : "text-cyan-900",
                  )}
                >
                  Kelas Perawatan
                </label>
                <select
                  name="kelasPerawatan"
                  value={formData.kelasPerawatan}
                  disabled={formData.jenisPembiayaan === "BPJS"}
                  onChange={handleChange}
                  className={cn(
                    "h-8 sm:h-8.5 w-full rounded-md border px-2.5 text-xs font-semibold outline-none focus:ring-2",
                    formData.jenisPembiayaan === "BPJS" && "opacity-75 cursor-not-allowed bg-slate-100 dark:bg-black/20",
                    isDark
                      ? "border-cyan-700/50 bg-black/40 text-white focus:ring-cyan-400/30 [color-scheme:dark]"
                      : "border-slate-300 bg-white text-slate-900 focus:ring-cyan-500/35 [color-scheme:light]",
                  )}
                >
                  <option value="Kelas 1">1</option>
                  <option value="Kelas 2">2</option>
                  <option value="Kelas 3">3 {formData.jenisPembiayaan === "BPJS" ? "(PBI: Kelas 3)" : ""}</option>
                </select>
              </div>

              <InputField
                label={formData.jenisPembiayaan === "Asuransi" ? "Nama Asuransi" : "Asuransi (opsional)"}
                name="asuransi"
                value={formData.asuransi}
                onChange={handleChange}
                colSpan
                required={formData.jenisPembiayaan === "Asuransi"}
                placeholder={
                  formData.jenisPembiayaan === "Asuransi"
                    ? "Contoh: Mandiri Inhealth, Prudential, BPJS Ketenagakerjaan, dsb."
                    : "Opsional jika ada penjamin asuransi tambahan"
                }
                isDark={isDark}
              />
            </div>

            {error && (
              <p
                className={cn(
                  "mx-auto mt-2.5 max-w-full text-left text-xs whitespace-pre-line rounded-lg border px-3 py-1.5",
                  isDark
                    ? "border-red-400/70 bg-red-950/70 text-white"
                    : "border-red-400/50 bg-red-50 text-red-900",
                )}
                role="alert"
              >
                {error}
              </p>
            )}

            <div className="mt-3 flex w-full flex-row justify-end gap-2 sm:mt-4 sm:gap-2.5">
              <button
                type="button"
                onClick={handleClose}
                className={cn(
                  "h-8 sm:h-8.5 shrink-0 rounded-md border bg-transparent px-3.5 text-xs font-medium transition-all",
                  isDark
                    ? "border-yellow-400/50 text-yellow-400 hover:bg-yellow-400/20"
                    : "border-amber-600/50 text-amber-800 hover:bg-amber-100/80",
                )}
              >
                ✖ Batal
              </button>
              <button
                type="submit"
                disabled={loading || rmChecking}
                className={cn(
                  "h-8 sm:h-8.5 shrink-0 rounded-md border border-cyan-400/50 bg-cyan-600/70 px-4 text-xs font-semibold shadow-[0_0_10px_rgba(0,255,255,0.4)] transition-all hover:bg-cyan-500/80 hover:shadow-[0_0_15px_rgba(0,255,255,0.7)] disabled:opacity-60",
                  isDark ? "text-white" : "text-white",
                )}
              >
                {loading ? primaryLoadingLabel : primaryLabel}
              </button>
            </div>
            </form>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

function InputField({
  label,
  name,
  value,
  onChange,
  onBlur,
  type = "text",
  colSpan = false,
  required = false,
  placeholder,
  autoComplete,
  isDark,
  inputRef,
}: {
  label: string;
  name: string;
  value: any;
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onBlur?: (e: React.FocusEvent<HTMLInputElement>) => void;
  type?: string;
  colSpan?: boolean;
  required?: boolean;
  placeholder?: string;
  autoComplete?: string;
  isDark: boolean;
  inputRef?: React.RefObject<HTMLInputElement | null>;
}) {
  return (
    <div className={colSpan ? "col-span-1 sm:col-span-2" : "col-span-1"}>
      <label
        className={cn(
          "mb-0.5 block text-[11px] font-semibold sm:text-xs",
          isDark ? "text-white" : "text-cyan-900",
        )}
      >
        {label}
        {required ? <span className="ml-0.5 font-bold text-rose-500 dark:text-rose-400">*</span> : null}
      </label>
      <input
        ref={inputRef}
        type={type}
        name={name}
        value={value}
        onChange={onChange}
        onBlur={onBlur}
        placeholder={placeholder}
        autoComplete={autoComplete}
        className={cn(
          "h-8 sm:h-8.5 w-full rounded-md border px-2.5 text-xs font-semibold outline-none focus:ring-2",
          isDark
            ? "border-cyan-700/50 bg-black/40 text-white placeholder:text-white/60 focus:ring-cyan-400/30 [color-scheme:dark]"
            : "border-slate-300 bg-white text-slate-900 placeholder:text-slate-400 focus:ring-cyan-500/35 [color-scheme:light]",
        )}
      />
    </div>
  );
}
