-- Tambah kolom data Konferensi Jantung pada tabel public.tindakan
alter table public.tindakan
  add column if not exists konferensi_jantung jsonb;

comment on column public.tindakan.konferensi_jantung is
  'Data Konferensi Jantung (angina_ccs, nyha_class, lvef_biplane, syntax_score_pci, syntax_score_cabg, euro_score, grace_score, dpjp_btkv, dpjp_intervensi, keputusan_override, catatan_tambahan)';
