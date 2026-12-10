"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Printer, Save } from "lucide-react";
import { toast } from "sonner";
import type {
  KonferensiJantungData,
  TindakanJoinResult,
} from "../bridge/mapping.types";
import {
  buildKonferensiJantungReportHtml,
  detectKesimpulanKoroner,
  detectKomorbiditas,
  KESIMPULAN_KORONER_OPTIONS,
  KOMORBIDITAS_OPTIONS,
  parseCoronaryVessels,
  resolveKeputusanKonferensi,
} from "../lib/konferensiJantungReportTemplate";
import { printReportHtml } from "../lib/reportExport";
import { useMasterDoctors } from "@/app/hooks/useMasterData";
import {
  DoctorCombobox,
  type DoctorOption,
} from "@/components/ui/doctor-combobox";
import { cn } from "@/lib/utils";

const ANGINA_OPTIONS = ["CCS I", "CCS II", "CCS III", "CCS IV"] as const;
const NYHA_OPTIONS = ["NYHA I", "NYHA II", "NYHA III", "NYHA IV"] as const;
const KEPUTUSAN_OPTIONS = ["PCI", "CABG", "Lain-lain"] as const;

type Props = {
  record: TindakanJoinResult;
  onSaved?: (data: KonferensiJantungData) => void;
  onTemuanSaved?: (temuanPembuluh: string | null) => void;
};

export default function KonferensiJantungBlock({
  record,
  onSaved,
  onTemuanSaved,
}: Props) {
  const tindakanId = String(record.id ?? "").trim();
  const initialData = useMemo<KonferensiJantungData>(
    () => (record.konferensi_jantung && typeof record.konferensi_jantung === "object"
      ? record.konferensi_jantung
      : {}),
    [record.konferensi_jantung],
  );

  const [form, setForm] = useState<KonferensiJantungData>(initialData);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const lastIdRef = useRef<string>(tindakanId);

  const { doctors: rawDoctors } = useMasterDoctors();
  const doctorOptions = useMemo<DoctorOption[]>(
    () =>
      rawDoctors.map((r: any) => ({
        id: r.id,
        nama_dokter: r.nama_dokter,
        spesialis: r.spesialis,
        aktif: r.aktif,
      })),
    [rawDoctors],
  );

  useEffect(() => {
    if (lastIdRef.current !== tindakanId) {
      lastIdRef.current = tindakanId;
      setForm(initialData);
      setSavedAt(null);
    }
  }, [tindakanId, initialData]);

  const komorbiditasActive = useMemo(
    () => detectKomorbiditas(record.faktor_risiko, form.komorbiditas_tambahan),
    [record.faktor_risiko, form.komorbiditas_tambahan],
  );

  const vesselsFromRecord = useMemo(
    () => parseCoronaryVessels(record.temuan_pembuluh),
    [record.temuan_pembuluh],
  );
  const [vesselDraft, setVesselDraft] = useState(vesselsFromRecord);

  useEffect(() => {
    setVesselDraft(vesselsFromRecord);
  }, [vesselsFromRecord, tindakanId]);

  const formattedTemuanPembuluh = useMemo(() => {
    const parts: string[] = [];
    if (vesselDraft.lm.trim()) parts.push(`LM: ${vesselDraft.lm.trim()}`);
    if (vesselDraft.lad.trim()) parts.push(`LAD: ${vesselDraft.lad.trim()}`);
    if (vesselDraft.lcx.trim()) parts.push(`LCX: ${vesselDraft.lcx.trim()}`);
    if (vesselDraft.rca.trim()) parts.push(`RCA: ${vesselDraft.rca.trim()}`);
    return parts.join("\n");
  }, [vesselDraft]);

  const kesimpulanActive = useMemo(
    () =>
      detectKesimpulanKoroner(
        record.kesimpulan_laporan,
        formattedTemuanPembuluh || record.temuan_pembuluh,
      ),
    [record.kesimpulan_laporan, formattedTemuanPembuluh, record.temuan_pembuluh],
  );

  async function saveTemuanPembuluh() {
    if (!tindakanId) return;
    const nextVal = formattedTemuanPembuluh.trim() || null;
    const prevVal = String(record.temuan_pembuluh ?? "").trim() || null;
    if (nextVal === prevVal) return;

    setSaving(true);
    try {
      const res = await fetch(
        `/api/tindakan/${encodeURIComponent(tindakanId)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ temuan_pembuluh: nextVal }),
        },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json?.message || "Gagal menyimpan Angiografi Koroner.");
      }
      setSavedAt(
        new Date().toLocaleTimeString("id-ID", {
          hour: "2-digit",
          minute: "2-digit",
        }),
      );
      onTemuanSaved?.(nextVal);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Gagal menyimpan Angiografi Koroner.",
      );
    } finally {
      setSaving(false);
    }
  }

  const keputusanResolved = useMemo(
    () => resolveKeputusanKonferensi(form, record.plan_medis),
    [form, record.plan_medis],
  );

  async function saveData(nextForm: KonferensiJantungData) {
    if (!tindakanId) return;
    setSaving(true);
    try {
      const res = await fetch(
        `/api/tindakan/${encodeURIComponent(tindakanId)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ konferensi_jantung: nextForm }),
        },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json?.message || "Gagal menyimpan Konferensi Jantung.");
      }
      setSavedAt(
        new Date().toLocaleTimeString("id-ID", {
          hour: "2-digit",
          minute: "2-digit",
        }),
      );
      onSaved?.(nextForm);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Gagal menyimpan data konferensi.",
      );
    } finally {
      setSaving(false);
    }
  }

  function updateField<K extends keyof KonferensiJantungData>(
    key: K,
    value: KonferensiJantungData[K],
    autoSaveNow = false,
  ) {
    const next = { ...form, [key]: value };
    setForm(next);
    if (autoSaveNow) {
      void saveData(next);
    }
  }

  function toggleKomorbiditas(item: string) {
    const current = new Set(form.komorbiditas_tambahan ?? []);
    if (current.has(item)) {
      current.delete(item);
    } else {
      current.add(item);
    }
    updateField("komorbiditas_tambahan", Array.from(current), true);
  }

  function handlePrint() {
    const mergedRecord: TindakanJoinResult = {
      ...record,
      temuan_pembuluh: formattedTemuanPembuluh || record.temuan_pembuluh,
      konferensi_jantung: form,
    };
    const html = buildKonferensiJantungReportHtml(mergedRecord);
    printReportHtml(html);
  }

  const inputClass =
    "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 transition-colors focus:border-slate-600 focus:outline-none focus:ring-2 focus:ring-slate-500/20";
  const labelClass =
    "mb-1.5 block text-[10px] font-semibold uppercase tracking-wider text-slate-600";
  const cardClass =
    "rounded-lg border border-[#9AA8B8]/80 bg-[#E8EFF7] p-3";
  const pillActiveClass =
    "border-slate-800 bg-slate-800 text-white shadow-sm";
  const pillIdleClass =
    "border-slate-300 bg-white text-slate-700 hover:border-slate-400 hover:bg-slate-100";

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#9AA8B8]/80 bg-white/95 px-3 py-2.5">
        <div className="text-xs text-slate-600">
          <span className="font-semibold text-slate-800">
            Sinkron otomatis:
          </span>{" "}
          Nama, No. RM, Tgl DCA, Operator, Diagnosa, Faktor Risiko, &amp;
          Angiografi Koroner diambil dari tab Pasien &amp; Klinis.
        </div>
        <div className="flex items-center gap-2">
          {savedAt ? (
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700">
              <Check size={13} /> Tersimpan {savedAt}
            </span>
          ) : null}
          <button
            type="button"
            disabled={saving}
            onClick={() => void saveData(form)}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-slate-900 disabled:opacity-60"
          >
            <Save size={13} />
            {saving ? "Menyimpan..." : "Simpan"}
          </button>
          <button
            type="button"
            onClick={handlePrint}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100"
          >
            <Printer size={13} />
            Cetak Surat
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className={cardClass}>
          <label className={labelClass}>Tanggal Konferensi</label>
          <input
            type="date"
            value={form.tanggal_konferensi ?? ""}
            onChange={(e) => updateField("tanggal_konferensi", e.target.value)}
            onBlur={() => void saveData(form)}
            className={inputClass}
          />
        </div>
        <div className={cardClass}>
          <label className={labelClass}>
            Jam Konferensi (WIB)
            {record.fast_track_time_out && !form.jam_konferensi ? (
              <span className="ml-1.5 font-normal normal-case text-slate-500 dark:text-white/70">
                (fallback Time Out: {record.fast_track_time_out})
              </span>
            ) : null}
          </label>
          {(() => {
            const rawJam = String(form.jam_konferensi ?? "").replace(".", ":");
            const [hh = "", mm = ""] = rawJam.split(":");
            const commitJam = (nextH: string, nextM: string) => {
              if (!nextH && !nextM) {
                updateField("jam_konferensi", null, true);
                return;
              }
              const h = nextH || "00";
              const m = nextM || "00";
              updateField("jam_konferensi", `${h}:${m}`, true);
            };
            return (
              <div className="flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus-within:border-slate-600 focus-within:ring-2 focus-within:ring-slate-500/20">
                <select
                  aria-label="Jam (24 jam)"
                  value={hh}
                  onChange={(e) => commitJam(e.target.value, mm)}
                  className="w-full cursor-pointer bg-transparent py-0.5 text-center font-medium text-slate-900 focus:outline-none"
                >
                  <option value="">--</option>
                  {Array.from({ length: 24 }, (_, i) =>
                    String(i).padStart(2, "0"),
                  ).map((h) => (
                    <option key={h} value={h}>
                      {h}
                    </option>
                  ))}
                </select>
                <span className="font-bold text-slate-500">:</span>
                <select
                  aria-label="Menit"
                  value={mm}
                  onChange={(e) => commitJam(hh, e.target.value)}
                  className="w-full cursor-pointer bg-transparent py-0.5 text-center font-medium text-slate-900 focus:outline-none"
                >
                  <option value="">--</option>
                  {Array.from({ length: 60 }, (_, i) =>
                    String(i).padStart(2, "0"),
                  ).map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
                <span className="pl-1 text-[11px] font-semibold text-slate-500">
                  WIB
                </span>
              </div>
            );
          })()}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className={cardClass}>
          <div className={labelClass}>1. Gejala Klinis (Angina)</div>
          <div className="flex flex-wrap gap-1.5">
            {ANGINA_OPTIONS.map((opt) => {
              const active = form.angina_ccs === opt;
              return (
                <button
                  key={opt}
                  type="button"
                  onClick={() =>
                    updateField("angina_ccs", active ? null : opt, true)
                  }
                  className={cn(
                    "cursor-pointer rounded-md border px-2.5 py-1.5 text-xs font-semibold transition-colors",
                    active ? pillActiveClass : pillIdleClass,
                  )}
                >
                  {opt}
                </button>
              );
            })}
          </div>
        </div>

        <div className={cardClass}>
          <div className={labelClass}>2. Kapasitas Fungsional</div>
          <div className="flex flex-wrap gap-1.5">
            {NYHA_OPTIONS.map((opt) => {
              const active = form.nyha_class === opt;
              return (
                <button
                  key={opt}
                  type="button"
                  onClick={() =>
                    updateField("nyha_class", active ? null : opt, true)
                  }
                  className={cn(
                    "cursor-pointer rounded-md border px-2.5 py-1.5 text-xs font-semibold transition-colors",
                    active ? pillActiveClass : pillIdleClass,
                  )}
                >
                  {opt}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div className={cardClass}>
        <div className={labelClass}>
          3. Komorbiditas{" "}
          <span className="font-normal normal-case text-slate-500 dark:text-white/70">
            (terdeteksi otomatis dari Faktor Risiko, bisa ditambah manual)
          </span>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {KOMORBIDITAS_OPTIONS.map((item) => {
            const active = komorbiditasActive.has(item);
            return (
              <button
                key={item}
                type="button"
                onClick={() => toggleKomorbiditas(item)}
                className={cn(
                  "cursor-pointer rounded-md border px-2.5 py-1.5 text-xs font-semibold transition-colors",
                  active ? pillActiveClass : pillIdleClass,
                )}
              >
                {item}
              </button>
            );
          })}
        </div>
      </div>

      <div className="rounded-lg border border-[#9AA8B8]/80 bg-white/85 p-3 text-xs">
        <div className={labelClass}>
          4. Angiografi Koroner{" "}
          <span className="font-normal normal-case text-slate-500">
            (terhubung 2 arah dengan Detail Anatomi di Tab Klinis)
          </span>
        </div>
        <div className="grid grid-cols-1 gap-2">
          {(
            [
              { key: "lm", label: "LM" },
              { key: "lad", label: "LAD" },
              { key: "lcx", label: "LCX" },
              { key: "rca", label: "RCA" },
            ] as const
          ).map(({ key, label }) => (
            <div key={key} className="flex items-center gap-2">
              <span className="w-10 shrink-0 text-xs font-bold text-slate-700">
                {label}
              </span>
              <input
                type="text"
                placeholder={`Isi temuan ${label}...`}
                value={vesselDraft[key]}
                onChange={(e) =>
                  setVesselDraft((prev) => ({ ...prev, [key]: e.target.value }))
                }
                onBlur={() => void saveTemuanPembuluh()}
                className={inputClass}
              />
            </div>
          ))}
        </div>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {KESIMPULAN_KORONER_OPTIONS.map((item) => (
            <span
              key={item}
              className={cn(
                "rounded-md border px-2 py-0.5 text-[11px] font-semibold",
                kesimpulanActive.has(item)
                  ? "border-emerald-700 bg-emerald-700 text-white"
                  : "border-slate-300 bg-slate-50 text-slate-500",
              )}
            >
              {item}
            </span>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
        <div className={cardClass}>
          <label className={labelClass}>5. LVEF Biplane (%)</label>
          <input
            type="text"
            placeholder="Mis. 26 %"
            value={form.lvef_biplane ?? ""}
            onChange={(e) => updateField("lvef_biplane", e.target.value)}
            onBlur={() => void saveData(form)}
            className={inputClass}
          />
        </div>
        <div className={cardClass}>
          <label className={labelClass}>6a. SYNTAX II (PCI)</label>
          <input
            type="text"
            placeholder="Mis. 64,6"
            value={form.syntax_score_pci ?? ""}
            onChange={(e) => updateField("syntax_score_pci", e.target.value)}
            onBlur={() => void saveData(form)}
            className={inputClass}
          />
        </div>
        <div className={cardClass}>
          <label className={labelClass}>6b. SYNTAX II (CABG)</label>
          <input
            type="text"
            placeholder="Mis. 39,7"
            value={form.syntax_score_cabg ?? ""}
            onChange={(e) => updateField("syntax_score_cabg", e.target.value)}
            onBlur={() => void saveData(form)}
            className={inputClass}
          />
        </div>
        <div className={cardClass}>
          <label className={labelClass}>7. EURO Score (%)</label>
          <input
            type="text"
            placeholder="Mis. 4,92%"
            value={form.euro_score ?? ""}
            onChange={(e) => updateField("euro_score", e.target.value)}
            onBlur={() => void saveData(form)}
            className={inputClass}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className={cardClass}>
          <div className={labelClass}>
            Keputusan Konferensi
            {!form.keputusan_override && keputusanResolved.choice ? (
              <span className="ml-1.5 font-normal normal-case text-emerald-700 dark:text-emerald-300">
                (auto dari Plan Medis: {keputusanResolved.choice})
              </span>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {KEPUTUSAN_OPTIONS.map((opt) => {
              const active = keputusanResolved.choice === opt;
              return (
                <button
                  key={opt}
                  type="button"
                  onClick={() =>
                    updateField(
                      "keputusan_override",
                      form.keputusan_override === opt ? null : opt,
                      true,
                    )
                  }
                  className={cn(
                    "cursor-pointer rounded-md border px-2.5 py-1.5 text-xs font-semibold transition-colors",
                    active ? pillActiveClass : pillIdleClass,
                  )}
                >
                  {opt}
                </button>
              );
            })}
          </div>
          {keputusanResolved.choice === "Lain-lain" ? (
            <input
              type="text"
              placeholder="Tuliskan keputusan lain-lain..."
              value={form.keputusan_lain_lain ?? ""}
              onChange={(e) =>
                updateField("keputusan_lain_lain", e.target.value)
              }
              onBlur={() => void saveData(form)}
              className={cn(inputClass, "mt-2")}
            />
          ) : null}
        </div>

        <div className={cardClass}>
          <label className={labelClass}>GRACE Score (Opsional)</label>
          <input
            type="text"
            placeholder="Skor GRACE bila ada..."
            value={form.grace_score ?? ""}
            onChange={(e) => updateField("grace_score", e.target.value)}
            onBlur={() => void saveData(form)}
            className={inputClass}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className={cardClass}>
          <label className={labelClass}>
            DPJP Bedah Torak dan Kardiovaskular
          </label>
          <DoctorCombobox
            options={doctorOptions}
            value={form.dpjp_btkv ?? ""}
            onChange={(val) => updateField("dpjp_btkv", val || null, true)}
            placeholder="Pilih DPJP BTKV..."
          />
        </div>
        <div className={cardClass}>
          <label className={labelClass}>
            DPJP Kardiologi Intervensi
            {!form.dpjp_intervensi && record.dokter ? (
              <span className="ml-1.5 font-normal normal-case text-emerald-700 dark:text-emerald-300">
                (sama dengan Dokter)
              </span>
            ) : null}
          </label>
          <DoctorCombobox
            options={doctorOptions}
            value={form.dpjp_intervensi ?? record.dokter ?? ""}
            onChange={(val) => updateField("dpjp_intervensi", val || null, true)}
            placeholder="Pilih DPJP Kardiologi Intervensi..."
          />
        </div>
      </div>

      <div className={cardClass}>
        <label className={labelClass}>Catatan Tambahan (Opsional)</label>
        <textarea
          rows={2}
          placeholder="Catatan rapat konferensi jantung..."
          value={form.catatan_tambahan ?? ""}
          onChange={(e) => updateField("catatan_tambahan", e.target.value)}
          onBlur={() => void saveData(form)}
          className={inputClass}
        />
      </div>
    </div>
  );
}
