export function renderBotDashboardHtml(): string {
  return `<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Konsol Bot SIMRS — IDIK</title>
  <style>
    :root {
      --bg: #f4f6f9;
      --surface: #ffffff;
      --surface-muted: #f8fafc;
      --border: #dce2ec;
      --border-strong: #c2ccdc;
      --navy: #14253d;
      --navy-soft: #1f3656;
      --text: #0f172a;
      --text-muted: #475569;
      --text-subtle: #64748b;
      --accent: #0f5ea8;
      --accent-hover: #0b4c8a;
      --ok: #0f766e;
      --ok-bg: #ecfdf5;
      --ok-border: #a7f3d0;
      --warn: #b45309;
      --warn-bg: #fffbeb;
      --warn-border: #fde68a;
      --err: #b91c1c;
      --err-bg: #fef2f2;
      --err-border: #fecaca;
      --radius-md: 8px;
      --radius-lg: 10px;
      --font-sans: Inter, "Segoe UI", system-ui, -apple-system, sans-serif;
      --font-mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    }

    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: var(--bg);
      color: var(--text);
      font-family: var(--font-sans);
      font-size: 13px;
      line-height: 1.45;
      -webkit-font-smoothing: antialiased;
    }

    .topbar {
      background: var(--navy);
      color: #ffffff;
      border-bottom: 1px solid rgba(255, 255, 255, 0.12);
      padding: 14px 20px;
    }
    .topbar-inner {
      max-width: 1320px;
      margin: 0 auto;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }
    .brand h1 {
      margin: 0;
      font-size: 16px;
      font-weight: 700;
      letter-spacing: -0.01em;
    }
    .brand p {
      margin: 2px 0 0;
      font-size: 12px;
      color: #cbd5e1;
    }
    .topbar-status {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    .status-tag {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 5px 10px;
      border-radius: 6px;
      font-size: 12px;
      font-weight: 600;
      background: rgba(255, 255, 255, 0.12);
      color: #ffffff;
      border: 1px solid rgba(255, 255, 255, 0.18);
    }
    .status-tag.running { background: #0f5ea8; border-color: #38bdf8; }
    .status-tag.done { background: #0f766e; border-color: #34d399; }
    .status-tag.warn { background: #92400e; border-color: #fbbf24; }
    .status-tag.error { background: #991b1b; border-color: #f87171; }
    .dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: currentColor;
      display: inline-block;
    }
    .dot.pulse { animation: pulse 1.2s ease-in-out infinite; }
    @keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.3; } }

    .container {
      max-width: 1320px;
      margin: 0 auto;
      padding: 16px 20px 32px;
      display: grid;
      gap: 14px;
    }

    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius-lg);
      padding: 14px 16px;
    }
    .card-head {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      margin-bottom: 12px;
    }
    .card-title {
      margin: 0;
      font-size: 13px;
      font-weight: 700;
      color: var(--text);
      text-transform: uppercase;
      letter-spacing: 0.03em;
    }

    .conn-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
      gap: 10px;
    }
    .conn-item {
      border: 1px solid var(--border);
      border-radius: var(--radius-md);
      padding: 10px 12px;
      background: var(--surface-muted);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }
    .conn-name { font-weight: 600; font-size: 12px; color: var(--text); }
    .conn-url { font-size: 11px; color: var(--text-subtle); font-family: var(--font-mono); word-break: break-all; }
    .badge {
      display: inline-flex;
      align-items: center;
      padding: 2px 8px;
      border-radius: 5px;
      font-size: 11px;
      font-weight: 700;
      white-space: nowrap;
      border: 1px solid transparent;
    }
    .badge-ok { background: var(--ok-bg); color: var(--ok); border-color: var(--ok-border); }
    .badge-warn { background: var(--warn-bg); color: var(--warn); border-color: var(--warn-border); }
    .badge-err { background: var(--err-bg); color: var(--err); border-color: var(--err-border); }
    .badge-muted { background: #f1f5f9; color: #334155; border-color: #cbd5e1; }
    .badge-info { background: #eff6ff; color: #1d4ed8; border-color: #bfdbfe; }

    .banner {
      padding: 10px 12px;
      border-radius: var(--radius-md);
      font-size: 12px;
      font-weight: 500;
      display: none;
    }
    .banner.show { display: block; }
    .banner.info { background: #eff6ff; border: 1px solid #bfdbfe; color: #1e40af; }
    .banner.warn { background: var(--warn-bg); border: 1px solid var(--warn-border); color: var(--warn); }
    .banner.err { background: var(--err-bg); border: 1px solid var(--err-border); color: var(--err); }

    .workflow-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
      gap: 10px;
      margin-bottom: 14px;
    }
    .wf-option {
      text-align: left;
      height: auto;
      padding: 11px 13px;
      border-radius: var(--radius-md);
      border: 1px solid var(--border-strong);
      background: var(--surface-muted);
      color: var(--text);
      display: flex;
      flex-direction: column;
      gap: 3px;
    }
    .wf-option:hover:not(:disabled) {
      background: #eef4fb;
      border-color: var(--accent);
    }
    .wf-option.active {
      background: #eff6ff;
      border-color: var(--accent);
      box-shadow: inset 0 0 0 1px var(--accent);
    }
    .wf-title {
      font-size: 13px;
      font-weight: 700;
      color: var(--text);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .wf-desc {
      font-size: 11.5px;
      font-weight: 400;
      color: var(--text-muted);
      line-height: 1.4;
    }

    .controls-row {
      display: flex;
      flex-wrap: wrap;
      align-items: flex-end;
      gap: 12px;
    }
    .field {
      display: flex;
      flex-direction: column;
      gap: 4px;
      min-width: 130px;
    }
    .field label {
      font-size: 11px;
      font-weight: 600;
      color: var(--text-muted);
    }
    .field input {
      height: 36px;
      padding: 0 10px;
      border: 1px solid var(--border-strong);
      border-radius: 6px;
      background: #ffffff;
      color: var(--text);
      font-size: 13px;
      font-family: var(--font-sans);
      font-variant-numeric: tabular-nums;
    }
    .field input:focus {
      outline: 2px solid var(--accent);
      outline-offset: 1px;
      border-color: var(--accent);
    }

    .actions {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      margin-left: auto;
    }
    button {
      height: 36px;
      padding: 0 14px;
      border-radius: 6px;
      font-size: 12px;
      font-weight: 600;
      font-family: var(--font-sans);
      cursor: pointer;
      border: 1px solid var(--border-strong);
      background: #ffffff;
      color: var(--text);
      transition: background 0.12s ease, border-color 0.12s ease;
    }
    button:hover:not(:disabled) { background: #f1f5f9; }
    button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    button:disabled { opacity: 0.45; cursor: not-allowed; }
    .btn-primary {
      background: var(--accent);
      border-color: var(--accent);
      color: #ffffff;
    }
    .btn-primary:hover:not(:disabled) { background: var(--accent-hover); }
    .btn-dry {
      background: var(--navy);
      border-color: var(--navy);
      color: #ffffff;
    }
    .btn-dry:hover:not(:disabled) { background: var(--navy-soft); }
    .btn-danger {
      background: #ffffff;
      border-color: #fca5a5;
      color: var(--err);
    }
    .btn-danger:hover:not(:disabled) { background: var(--err-bg); }
    .btn-sm { height: 30px; padding: 0 10px; font-size: 11px; }

    .progress-wrap {
      margin-bottom: 12px;
    }
    .progress-meta {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      gap: 10px;
      margin-bottom: 6px;
      font-size: 12px;
      font-variant-numeric: tabular-nums;
    }
    .progress-track {
      height: 10px;
      border-radius: 6px;
      background: #e2e8f0;
      overflow: hidden;
    }
    .progress-fill {
      height: 100%;
      width: 0%;
      background: var(--accent);
      transition: width 0.25s ease;
    }
    .progress-fill.done { background: var(--ok); }

    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
      gap: 10px;
    }
    .kpi {
      border: 1px solid var(--border);
      border-radius: var(--radius-md);
      padding: 10px 12px;
      background: var(--surface-muted);
    }
    .kpi-label {
      font-size: 11px;
      font-weight: 600;
      color: var(--text-subtle);
      text-transform: uppercase;
      letter-spacing: 0.02em;
    }
    .kpi-value {
      margin-top: 4px;
      font-size: 22px;
      font-weight: 700;
      color: var(--text);
      font-variant-numeric: tabular-nums;
      line-height: 1.2;
    }
    .kpi-sub {
      margin-top: 3px;
      font-size: 11px;
      color: var(--text-muted);
      font-variant-numeric: tabular-nums;
    }
    .kpi-value.ok { color: var(--ok); }
    .kpi-value.err { color: var(--err); }

    .tabs {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 10px;
      border-bottom: 1px solid var(--border);
      padding-bottom: 10px;
      margin-bottom: 12px;
    }
    .tab-btns {
      display: flex;
      gap: 6px;
    }
    .tab-btn {
      height: 32px;
      padding: 0 12px;
      border-radius: 6px;
      background: transparent;
      border: 1px solid transparent;
      color: var(--text-muted);
      font-weight: 600;
    }
    .tab-btn.active {
      background: var(--navy);
      color: #ffffff;
    }

    .table-tools {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }
    .table-tools input[type="search"],
    .table-tools select {
      height: 32px;
      padding: 0 10px;
      border: 1px solid var(--border-strong);
      border-radius: 6px;
      font-size: 12px;
      background: #ffffff;
      color: var(--text);
    }

    .table-wrap {
      border: 1px solid var(--border);
      border-radius: var(--radius-md);
      overflow: auto;
      max-height: 430px;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 12px;
      font-variant-numeric: tabular-nums;
    }
    thead th {
      position: sticky;
      top: 0;
      z-index: 2;
      background: #eef2f7;
      color: #1e293b;
      text-align: left;
      font-weight: 700;
      padding: 8px 10px;
      border-bottom: 1px solid var(--border-strong);
      white-space: nowrap;
    }
    tbody td {
      padding: 7px 10px;
      border-bottom: 1px solid #eef2f6;
      vertical-align: top;
    }
    tbody tr:hover { background: #f8fafc; }
    .mono { font-family: var(--font-mono); }
    .empty-cell {
      text-align: center;
      padding: 28px 12px;
      color: var(--text-subtle);
    }
    .patch-list {
      display: flex;
      flex-direction: column;
      gap: 2px;
      font-size: 11px;
    }
    .patch-key { font-weight: 600; color: var(--text-muted); }

    .console-box {
      background: #0f172a;
      color: #e2e8f0;
      border-radius: var(--radius-md);
      padding: 12px;
      font-family: var(--font-mono);
      font-size: 11.5px;
      line-height: 1.55;
      max-height: 430px;
      overflow: auto;
      white-space: pre-wrap;
      word-break: break-word;
    }
    .log-line { margin: 0 0 2px; }
    .log-time { color: #94a3b8; margin-right: 8px; }
    .log-warn { color: #fbbf24; }
    .log-error { color: #f87171; }
    .hidden { display: none !important; }
  </style>
</head>
<body>
  <header class="topbar">
    <div class="topbar-inner">
      <div class="brand">
        <h1>Konsol Bot SIMRS — IDIK</h1>
        <p id="brandSubtitle">Sinkronisasi lokal data SIMRS (read-only) ke IDIK: Master Pasien &amp; Kelas Pembiayaan Cetak SEP</p>
      </div>
      <div class="topbar-status">
        <span id="lockBadge" class="status-tag warn hidden">Bot CLI lain sedang aktif</span>
        <span id="runBadge" class="status-tag">
          <span id="runDot" class="dot"></span>
          <span id="runStatusText">Siap</span>
        </span>
      </div>
    </div>
  </header>

  <main class="container">
    <div id="alertBanner" class="banner"></div>

    <section class="card">
      <div class="card-head">
        <h2 class="card-title">Status Koneksi Jaringan RS &amp; IDIK</h2>
        <button id="btnPreflight" type="button" class="btn-sm">Cek Koneksi</button>
      </div>
      <div class="conn-grid">
        <div class="conn-item">
          <div>
            <div class="conn-name">SIMRS Web (Pasien &amp; Cetak SEP)</div>
            <div id="urlSimrsWeb" class="conn-url">-</div>
          </div>
          <span id="badgeSimrsWeb" class="badge badge-muted">Belum dicek</span>
        </div>
        <div class="conn-item">
          <div>
            <div class="conn-name">API getPasien (Fallback)</div>
            <div id="urlGetPasien" class="conn-url">-</div>
          </div>
          <span id="badgeGetPasien" class="badge badge-muted">Belum dicek</span>
        </div>
        <div class="conn-item">
          <div>
            <div class="conn-name">IDIK App (Tujuan Simpan)</div>
            <div id="urlIdik" class="conn-url">-</div>
          </div>
          <span id="badgeIdik" class="badge badge-muted">Belum dicek</span>
        </div>
      </div>
    </section>

    <section class="card">
      <div class="card-head">
        <h2 class="card-title">Alur &amp; Kontrol Sinkronisasi SIMRS</h2>
      </div>
      <div class="workflow-grid" role="radiogroup" aria-label="Pilih alur sinkronisasi SIMRS">
        <button id="wfPasien" type="button" class="wf-option active" data-workflow="pasien-empty">
          <span class="wf-title">
            <span>Master Pasien (Demografi Kosong)</span>
            <span class="badge badge-muted">Menu Pasien</span>
          </span>
          <span class="wf-desc">Isi <code>tgl_lahir</code>, <code>alamat</code>, dan <code>no_telp</code> kosong di Master Pasien IDIK dari SIMRS Web + API getPasien.</span>
        </button>
        <button id="wfSepKelas" type="button" class="wf-option" data-workflow="tindakan-sep-kelas">
          <span class="wf-title">
            <span>Kelas Pembiayaan Tindakan</span>
            <span class="badge badge-info">Cetak SEP (SEP_2)</span>
          </span>
          <span class="wf-desc">Isi <code>kelas_pembiayaan</code> kosong di Tindakan IDIK dari menu <strong>Cetak SEP</strong> kolom <strong>Jenis</strong> &amp; <strong>Kelas</strong> (BPJS-PBI / NPBI).</span>
        </button>
      </div>
      <div class="controls-row">
        <div class="field">
          <label id="lblLimit" for="inpLimit">Batas Baris (0 = semua)</label>
          <input id="inpLimit" type="number" min="0" max="10000" value="0" />
        </div>
        <div class="field">
          <label for="inpOffset">Mulai dari indeks (offset)</label>
          <input id="inpOffset" type="number" min="0" max="10000" value="0" />
        </div>
        <div class="field">
          <label for="inpConc">Konkurensi (1–10)</label>
          <input id="inpConc" type="number" min="1" max="10" value="6" />
        </div>
        <div class="actions">
          <button id="btnDryRun" type="button" class="btn-dry">Jalankan Dry-Run</button>
          <button id="btnWrite" type="button" class="btn-primary">Jalankan Write (Simpan ke IDIK)</button>
          <button id="btnStop" type="button" class="btn-danger" disabled>Hentikan</button>
          <button id="btnClear" type="button">Bersihkan Log</button>
        </div>
      </div>
    </section>

    <section class="card">
      <div class="card-head">
        <h2 class="card-title">Progres &amp; Statistik</h2>
        <span id="timingText" style="font-size: 12px; color: var(--text-muted); font-variant-numeric: tabular-nums;">-</span>
      </div>
      <div class="progress-wrap">
        <div class="progress-meta">
          <strong id="progressLabel">0 / 0 pasien diproses</strong>
          <span id="progressPct">0%</span>
        </div>
        <div class="progress-track">
          <div id="progressFill" class="progress-fill"></div>
        </div>
      </div>
      <div class="kpi-grid">
        <div class="kpi">
          <div id="kpiMasterLabel" class="kpi-label">Master Pasien IDIK</div>
          <div id="kpiMaster" class="kpi-value">0</div>
          <div id="kpiIncomplete" class="kpi-sub">Belum lengkap: 0</div>
        </div>
        <div class="kpi">
          <div id="kpiFoundLabel" class="kpi-label">Ditemukan di SIMRS</div>
          <div id="kpiFound" class="kpi-value">0</div>
          <div id="kpiNotFound" class="kpi-sub">Tidak ditemukan: 0</div>
        </div>
        <div class="kpi">
          <div id="kpiPatchedLabel" class="kpi-label">Siap / Tersimpan</div>
          <div id="kpiPatched" class="kpi-value ok">0</div>
          <div id="kpiNoNew" class="kpi-sub">Kosong di SIMRS: 0</div>
        </div>
        <div class="kpi">
          <div class="kpi-label">Gagal</div>
          <div id="kpiFailed" class="kpi-value err">0</div>
          <div id="kpiUnlinked" class="kpi-sub">RM tindakan tanpa master: 0</div>
        </div>
        <div class="kpi">
          <div id="kpiFieldsLabel" class="kpi-label">Field Terisi</div>
          <div id="kpiFieldsTotal" class="kpi-value">0</div>
          <div id="kpiFieldsDetail" class="kpi-sub">Lahir 0 · Alamat 0 · Telp 0</div>
        </div>
      </div>
    </section>

    <section class="card">
      <div class="tabs">
        <div class="tab-btns">
          <button id="tabRows" type="button" class="tab-btn active">Hasil Per Pasien (<span id="rowsCount">0</span>)</button>
          <button id="tabLogs" type="button" class="tab-btn">Log Terminal (<span id="logsCount">0</span>)</button>
        </div>
        <div id="rowTools" class="table-tools">
          <select id="filterStatus" aria-label="Filter status">
            <option value="all">Semua status</option>
            <option value="patched">Tersimpan</option>
            <option value="preview">Preview (Dry-Run)</option>
            <option value="no_new_data">Kosong di SIMRS</option>
            <option value="not_found">Tidak ditemukan</option>
            <option value="failed">Gagal</option>
          </select>
          <input id="searchRm" type="search" placeholder="Cari No. RM atau nama..." />
        </div>
      </div>

      <div id="panelRows" class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Waktu</th>
              <th>No. RM</th>
              <th>Nama Pasien</th>
              <th>Field Kosong</th>
              <th>Nilai yang Diisi</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody id="rowsTbody">
            <tr><td colspan="6" class="empty-cell">Belum ada data. Klik "Jalankan Dry-Run" atau "Jalankan Write" untuk memulai.</td></tr>
          </tbody>
        </table>
      </div>

      <div id="panelLogs" class="console-box hidden"></div>
    </section>
  </main>

  <script>
    const state = {
      workflow: "pasien-empty",
      selectedWorkflow: "pasien-empty",
      status: "idle",
      mode: "dry-run",
      source: "ui",
      startedAt: null,
      finishedAt: null,
      error: null,
      externalLock: { locked: false },
      stats: null,
      preflight: null,
      rows: [],
      logs: [],
      activeTab: "rows",
    };

    function activeStatsWorkflow() {
      return (state.stats && state.stats.workflow) || state.workflow || state.selectedWorkflow || "pasien-empty";
    }

    function renderWorkflowPicker() {
      const runningViaUi = state.status === "running" && state.source !== "cli";
      const extLocked = Boolean(state.externalLock && state.externalLock.locked && !runningViaUi);
      const anyRunning = runningViaUi || extLocked;
      const sel = state.selectedWorkflow;
      $("wfPasien").classList.toggle("active", sel === "pasien-empty");
      $("wfSepKelas").classList.toggle("active", sel === "tindakan-sep-kelas");
      $("wfPasien").disabled = anyRunning;
      $("wfSepKelas").disabled = anyRunning;
      $("lblLimit").textContent =
        sel === "tindakan-sep-kelas" ? "Batas Tindakan (0 = semua)" : "Batas Pasien (0 = semua)";
    }

    const $ = (id) => document.getElementById(id);

    function fmtNum(n) {
      return Number(n || 0).toLocaleString("id-ID");
    }

    function esc(str) {
      return String(str ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
    }

    function fmtTime(iso) {
      if (!iso) return "-";
      const d = new Date(iso);
      if (isNaN(d.getTime())) return "-";
      return d.toLocaleTimeString("id-ID", { hour12: false });
    }

    function renderPreflight(pf, urls) {
      if (urls) {
        $("urlSimrsWeb").textContent = urls.simrsWebUrl || "-";
        $("urlGetPasien").textContent = urls.simrsGetPasienUrl || "-";
        $("urlIdik").textContent = urls.idikBaseUrl || "-";
      }
      if (!pf) return;
      const setBadge = (elId, check) => {
        const el = $(elId);
        if (!check) {
          el.className = "badge badge-muted";
          el.textContent = "Belum dicek";
          return;
        }
        if (check.ok) {
          el.className = "badge badge-ok";
          el.textContent = "OK · " + check.ms + " ms";
        } else {
          el.className = "badge badge-err";
          el.textContent = "Gagal · " + (check.detail || "error");
        }
      };
      setBadge("badgeSimrsWeb", pf.simrsWeb);
      setBadge("badgeGetPasien", pf.getPasien);
      setBadge("badgeIdik", pf.idik);
    }

    function renderStatus() {
      const runningViaUi = state.status === "running" && state.source !== "cli";
      const extLocked = Boolean(state.externalLock && state.externalLock.locked && !runningViaUi);
      const anyRunning = runningViaUi || extLocked;

      const lockBadge = $("lockBadge");
      if (extLocked) {
        lockBadge.classList.remove("hidden");
        const owner = state.externalLock.owner || "CLI";
        lockBadge.textContent = "Memantau proses CLI (" + owner + ")";
      } else {
        lockBadge.classList.add("hidden");
      }

      const runBadge = $("runBadge");
      const runDot = $("runDot");
      const runText = $("runStatusText");
      runBadge.className = "status-tag";
      runDot.className = "dot";

      if (runningViaUi) {
        runBadge.classList.add("running");
        runDot.classList.add("pulse");
        runText.textContent = state.mode === "write" ? "Berjalan (Write)" : "Berjalan (Dry-Run)";
      } else if (extLocked) {
        runBadge.classList.add("running");
        runDot.classList.add("pulse");
        runText.textContent =
          state.mode === "write" ? "Berjalan via CLI (Write)" : "Berjalan via CLI (Dry-Run)";
      } else if (state.status === "done") {
        runBadge.classList.add("done");
        runText.textContent = state.source === "cli" ? "Selesai (CLI)" : "Selesai";
      } else if (state.status === "aborted") {
        runBadge.classList.add("warn");
        runText.textContent = "Dihentikan";
      } else if (state.status === "error") {
        runBadge.classList.add("error");
        runText.textContent = "Error";
      } else {
        runText.textContent = "Siap";
      }

      $("btnDryRun").disabled = anyRunning;
      $("btnWrite").disabled = anyRunning;
      $("btnStop").disabled = !runningViaUi;
      $("btnClear").disabled = anyRunning;
      renderWorkflowPicker();

      const banner = $("alertBanner");
      if (state.error) {
        banner.className = "banner err show";
        banner.textContent = "Terjadi kesalahan: " + state.error;
      } else if (extLocked) {
        const s = state.stats;
        if (s && s.targetTotal > 0) {
          const isWrite = state.mode === "write";
          const savedVal = isWrite ? s.patched : s.readyToPatch;
          const savedText = isWrite ? "berhasil diisi ke IDIK" : "siap diisi";
          banner.className = "banner info show";
          banner.textContent =
            "Proses CLI sedang berjalan (" +
            (isWrite ? "Write" : "Dry-Run") +
            "): " +
            fmtNum(s.checked) +
            " / " +
            fmtNum(s.targetTotal) +
            " pasien diproses (" +
            fmtNum(s.simrsFound) +
            " ditemukan di SIMRS, " +
            fmtNum(savedVal) +
            " " +
            savedText +
            ", " +
            fmtNum(s.failed) +
            " gagal). Tombol kontrol UI akan aktif kembali setelah selesai.";
        } else {
          banner.className = "banner warn show";
          banner.textContent =
            "Bot CLI sedang berjalan (" +
            (state.externalLock.owner || "fill-empty") +
            "). Menunggu pembaruan progres...";
        }
      } else {
        banner.className = "banner";
        banner.textContent = "";
      }
    }

    function renderStats() {
      const s = state.stats;
      const wf = activeStatsWorkflow();
      const isSep = wf === "tindakan-sep-kelas";
      const unit = isSep ? "tindakan" : "pasien";

      $("kpiMasterLabel").textContent = isSep ? "Tindakan IDIK" : "Master Pasien IDIK";
      $("kpiFoundLabel").textContent = isSep ? "SEP Ditemukan" : "Ditemukan di SIMRS";
      $("kpiFieldsLabel").textContent = isSep ? "Jenis Pembiayaan (SEP)" : "Field Terisi";

      if (!s) {
        $("progressLabel").textContent = "0 / 0 " + unit + " diproses";
        return;
      }
      const pct = s.targetTotal > 0 ? Math.min(100, Math.round((s.checked / s.targetTotal) * 100)) : 0;
      $("progressLabel").textContent =
        fmtNum(s.checked) + " / " + fmtNum(s.targetTotal) + " " + unit + " diproses";
      $("progressPct").textContent = pct + "%";
      const fill = $("progressFill");
      fill.style.width = pct + "%";
      fill.className = "progress-fill" + (state.status === "done" ? " done" : "");

      $("kpiMaster").textContent = fmtNum(s.masterTotal);
      $("kpiIncomplete").textContent =
        (isSep ? "Kelas pembiayaan kosong: " : "Belum lengkap: ") + fmtNum(s.incompleteTotal);
      $("kpiFound").textContent = fmtNum(s.simrsFound);
      $("kpiNotFound").textContent =
        (isSep ? "Tidak ada SEP: " : "Tidak ditemukan: ") + fmtNum(s.simrsNotFound);

      if (state.mode === "write") {
        $("kpiPatchedLabel").textContent = "Tersimpan ke IDIK";
        $("kpiPatched").textContent = fmtNum(s.patched);
      } else {
        $("kpiPatchedLabel").textContent = "Siap Diisi (Preview)";
        $("kpiPatched").textContent = fmtNum(s.readyToPatch);
      }
      $("kpiNoNew").textContent =
        (isSep ? "Jenis SEP kosong: " : "Kosong di SIMRS: ") + fmtNum(s.noNewData);
      $("kpiFailed").textContent = fmtNum(s.failed);
      $("kpiUnlinked").textContent =
        (isSep ? "No. RM unik dicek: " : "RM tindakan tanpa master: ") +
        fmtNum(s.unlinkedTindakanRms);

      if (isSep) {
        const pb = s.pembiayaanBreakdown || { bpjsPbi: 0, npbi: 0, umum: 0, asuransi: 0 };
        const totalPb = pb.bpjsPbi + pb.npbi + pb.umum + pb.asuransi;
        $("kpiFieldsTotal").textContent = fmtNum(totalPb);
        $("kpiFieldsDetail").textContent =
          "BPJS-PBI " +
          fmtNum(pb.bpjsPbi) +
          " · NPBI " +
          fmtNum(pb.npbi) +
          " · Lainnya " +
          fmtNum(pb.umum + pb.asuransi);
      } else {
        const f = s.filledFields || { tanggalLahir: 0, alamat: 0, noHP: 0 };
        const fieldsSum = f.tanggalLahir + f.alamat + f.noHP;
        if (fieldsSum === 0 && (s.patched > 0 || s.readyToPatch > 0) && state.source === "cli") {
          $("kpiFieldsTotal").textContent = "—";
          $("kpiFieldsDetail").textContent = "Rincian per field tercatat pada run berikutnya";
        } else {
          $("kpiFieldsTotal").textContent = fmtNum(fieldsSum);
          $("kpiFieldsDetail").textContent =
            "Lahir " + fmtNum(f.tanggalLahir) + " · Alamat " + fmtNum(f.alamat) + " · Telp " + fmtNum(f.noHP);
        }
      }

      if (state.startedAt) {
        const end = state.finishedAt ? new Date(state.finishedAt).getTime() : Date.now();
        const sec = Math.max(1, Math.round((end - new Date(state.startedAt).getTime()) / 1000));
        const rate = (s.checked / sec).toFixed(1);
        const mins = Math.floor(sec / 60);
        const remSec = sec % 60;
        const durText = mins > 0 ? mins + " mnt " + remSec + " dtk" : sec + " dtk";
        $("timingText").textContent = "Durasi " + durText + " · " + rate + " " + unit + "/dtk";
      }
    }

    function statusBadgeHtml(status, error) {
      if (status === "patched") return '<span class="badge badge-ok">Tersimpan</span>';
      if (status === "preview") return '<span class="badge badge-info">Preview</span>';
      if (status === "no_new_data") return '<span class="badge badge-muted">Kosong di SIMRS</span>';
      if (status === "not_found") return '<span class="badge badge-warn">Tidak ditemukan</span>';
      return '<span class="badge badge-err" title="' + esc(error || "") + '">Gagal</span>';
    }

    function renderRows() {
      $("rowsCount").textContent = String(state.rows.length);
      const filter = $("filterStatus").value;
      const q = $("searchRm").value.trim().toLowerCase();

      const filtered = state.rows.filter((r) => {
        if (filter !== "all" && r.status !== filter) return false;
        if (q) {
          const hay = (String(r.noRm || "") + " " + String(r.nama || "")).toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });

      const tbody = $("rowsTbody");
      if (filtered.length === 0) {
        const emptyMsg =
          state.rows.length === 0 && state.source === "cli" && state.stats && state.stats.checked > 0
            ? 'Proses berjalan melalui CLI. Pantau progres langsung di kartu statistik di atas atau buka tab "Log Terminal".'
            : state.rows.length === 0
              ? 'Belum ada data. Klik "Jalankan Dry-Run" atau "Jalankan Write" untuk memulai.'
              : "Tidak ada baris yang cocok.";
        tbody.innerHTML = '<tr><td colspan="6" class="empty-cell">' + esc(emptyMsg) + "</td></tr>";
        return;
      }

      const slice = filtered.slice(0, 250);
      tbody.innerHTML = slice
        .map((r) => {
          const entries = Object.entries(r.patchPreview || {});
          const patchHtml = entries.length
            ? '<div class="patch-list">' +
              entries
                .map(([k, v]) => '<div><span class="patch-key">' + esc(k) + ':</span> ' + esc(v) + "</div>")
                .join("") +
              "</div>"
            : '<span style="color:var(--text-subtle)">—</span>';
          return (
            "<tr>" +
            '<td class="mono">' + esc(fmtTime(r.at)) + "</td>" +
            '<td class="mono" style="font-weight:700">' + esc(r.noRm) + "</td>" +
            "<td>" + esc(r.nama || "—") + "</td>" +
            '<td class="mono">' + esc((r.missing || []).join(", ")) + "</td>" +
            "<td>" + patchHtml + "</td>" +
            "<td>" + statusBadgeHtml(r.status, r.error) + "</td>" +
            "</tr>"
          );
        })
        .join("");
    }

    function renderLogs() {
      $("logsCount").textContent = String(state.logs.length);
      const box = $("panelLogs");
      if (state.logs.length === 0) {
        box.textContent = "Belum ada log.";
        return;
      }
      box.innerHTML = state.logs
        .map((l) => {
          const cls = l.level === "error" ? "log-error" : l.level === "warn" ? "log-warn" : "";
          return (
            '<div class="log-line ' +
            cls +
            '"><span class="log-time">' +
            esc(fmtTime(l.at)) +
            "</span>" +
            esc(l.message) +
            "</div>"
          );
        })
        .join("");
      box.scrollTop = box.scrollHeight;
    }

    async function loadInitial() {
      const res = await fetch("/api/state");
      const data = await res.json();
      const wf = data.workflow || (data.stats && data.stats.workflow) || "pasien-empty";
      Object.assign(state, {
        workflow: wf,
        selectedWorkflow: wf,
        status: data.status,
        mode: data.mode,
        source: data.source || "ui",
        startedAt: data.startedAt,
        finishedAt: data.finishedAt,
        error: data.error,
        externalLock: data.externalLock || { locked: false },
        stats: data.stats,
        preflight: data.preflight,
        rows: data.rows || [],
        logs: data.logs || [],
      });
      renderPreflight(data.preflight, data.urls);
      renderStatus();
      renderStats();
      renderRows();
      renderLogs();
    }

    async function startJob(dryRun) {
      const workflow = state.selectedWorkflow;
      const limit = Number($("inpLimit").value || 0);
      const offset = Number($("inpOffset").value || 0);
      const concurrency = Number($("inpConc").value || 6);
      if (!dryRun) {
        const confirmMsg =
          workflow === "tindakan-sep-kelas"
            ? "Simpan kelas_pembiayaan kosong pada data Tindakan IDIK dari menu Cetak SEP (SEP_2) SIMRS? Data yang sudah terisi tidak akan ditimpa."
            : "Simpan data tgl_lahir, alamat, dan no_telp yang kosong dari SIMRS ke master pasien IDIK? Data yang sudah terisi tidak akan ditimpa.";
        const ok = confirm(confirmMsg);
        if (!ok) return;
      }
      const res = await fetch("/api/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workflow, dryRun, limit, offset, concurrency }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        state.error = json.error || "Gagal memulai bot";
        renderStatus();
      }
    }

    $("wfPasien").addEventListener("click", () => {
      state.selectedWorkflow = "pasien-empty";
      renderWorkflowPicker();
      if (!state.stats) renderStats();
    });
    $("wfSepKelas").addEventListener("click", () => {
      state.selectedWorkflow = "tindakan-sep-kelas";
      renderWorkflowPicker();
      if (!state.stats) renderStats();
    });

    $("btnDryRun").addEventListener("click", () => startJob(true));
    $("btnWrite").addEventListener("click", () => startJob(false));
    $("btnStop").addEventListener("click", async () => {
      $("btnStop").disabled = true;
      await fetch("/api/stop", { method: "POST" });
    });
    $("btnClear").addEventListener("click", async () => {
      await fetch("/api/clear", { method: "POST" });
      state.rows = [];
      state.logs = [];
      renderRows();
      renderLogs();
    });
    $("btnPreflight").addEventListener("click", async () => {
      $("btnPreflight").disabled = true;
      $("btnPreflight").textContent = "Mengecek...";
      try {
        await fetch("/api/preflight", { method: "POST" });
      } finally {
        $("btnPreflight").disabled = false;
        $("btnPreflight").textContent = "Cek Koneksi";
      }
    });

    $("filterStatus").addEventListener("change", renderRows);
    $("searchRm").addEventListener("input", renderRows);

    $("tabRows").addEventListener("click", () => {
      state.activeTab = "rows";
      $("tabRows").classList.add("active");
      $("tabLogs").classList.remove("active");
      $("panelRows").classList.remove("hidden");
      $("rowTools").classList.remove("hidden");
      $("panelLogs").classList.add("hidden");
    });
    $("tabLogs").addEventListener("click", () => {
      state.activeTab = "logs";
      $("tabLogs").classList.add("active");
      $("tabRows").classList.remove("active");
      $("panelLogs").classList.remove("hidden");
      $("panelRows").classList.add("hidden");
      $("rowTools").classList.add("hidden");
      renderLogs();
    });

    const es = new EventSource("/api/events");
    es.onmessage = (e) => {
      const msg = JSON.parse(e.data);
      if (msg.type === "sync") {
        const wf = msg.workflow || (msg.stats && msg.stats.workflow) || state.workflow;
        Object.assign(state, {
          workflow: wf,
          selectedWorkflow:
            msg.status === "running" || (msg.externalLock && msg.externalLock.locked)
              ? wf
              : state.selectedWorkflow,
          status: msg.status,
          mode: msg.mode,
          source: msg.source || "cli",
          startedAt: msg.startedAt,
          finishedAt: msg.finishedAt,
          error: msg.error || null,
          externalLock: msg.externalLock || { locked: false },
          stats: msg.stats || state.stats,
          rows: msg.rows || state.rows,
          logs: msg.logs || state.logs,
        });
        renderStatus();
        renderStats();
        renderRows();
        if (state.activeTab === "logs") renderLogs();
        else $("logsCount").textContent = String(state.logs.length);
      } else if (msg.type === "status") {
        if (msg.workflow) {
          state.workflow = msg.workflow;
          state.selectedWorkflow = msg.workflow;
        }
        state.status = msg.status;
        state.mode = msg.mode;
        state.source = msg.source || "ui";
        state.startedAt = msg.startedAt;
        state.finishedAt = msg.finishedAt;
        state.error = msg.error || null;
        state.externalLock = msg.externalLock || { locked: false };
        renderStatus();
        renderStats();
      } else if (msg.type === "preflight") {
        state.preflight = msg.preflight;
        renderPreflight(msg.preflight, msg.urls);
      } else if (msg.type === "stats") {
        state.stats = msg.stats;
        renderStats();
      } else if (msg.type === "row") {
        state.rows.unshift(msg.row);
        if (state.rows.length > 500) state.rows.length = 500;
        renderRows();
      } else if (msg.type === "log") {
        state.logs.push({ at: msg.at, level: msg.level, message: msg.message });
        if (state.logs.length > 400) state.logs.shift();
        if (state.activeTab === "logs") renderLogs();
        else $("logsCount").textContent = String(state.logs.length);
      }
    };

    setInterval(() => {
      if (state.status === "running" || (state.externalLock && state.externalLock.locked)) {
        renderStats();
      }
    }, 1000);

    loadInitial();
  </script>
</body>
</html>`;
}
