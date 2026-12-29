import { runFillAccession } from "../src/workflows/fill-accession.js";

function parseArgs(argv: string[]) {
  let write = false;
  let limit = 0;
  let offset = 0;
  let concurrency = 6;

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--write") {
      write = true;
    } else if (a === "--limit" && argv[i + 1]) {
      limit = Number(argv[++i]);
    } else if (a.startsWith("--limit=")) {
      limit = Number(a.slice("--limit=".length));
    } else if (a === "--offset" && argv[i + 1]) {
      offset = Number(argv[++i]);
    } else if (a.startsWith("--offset=")) {
      offset = Number(a.slice("--offset=".length));
    } else if (a === "--concurrency" && argv[i + 1]) {
      concurrency = Number(argv[++i]);
    } else if (a.startsWith("--concurrency=")) {
      concurrency = Number(a.slice("--concurrency=".length));
    } else if (a === "-h" || a === "--help") {
      console.log(`
Penggunaan:
  npm run fill-accession -- [opsi]

Opsi:
  --write           Simpan perubahan ke IDIK (default: dry-run saja)
  --limit N         Batasi jumlah baris tindakan yang dicek (0 = semua)
  --offset N        Mulai dari baris tindakan kosong ke-N
  --concurrency N   Jumlah lookup SIMRS paralel (1..10, default 6)

Sumber SIMRS (read-only):
  Menu History Pasien -> History Rawat Inap (ruang CATHLAB) -> tab Tindakan (kolom ID -> accession_no)
`);
      process.exit(0);
    }
  }

  return { write, limit, offset, concurrency };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const stats = await runFillAccession({
    dryRun: !args.write,
    limit: Number.isFinite(args.limit) ? args.limit : 0,
    offset: Number.isFinite(args.offset) ? args.offset : 0,
    concurrency: Number.isFinite(args.concurrency) ? args.concurrency : 6,
    source: "cli",
  });
  if (stats.failed > 0 && stats.patched === 0 && args.write) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error("[fill-accession] Gagal:", err);
  process.exit(1);
});
