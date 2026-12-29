#!/usr/bin/env tsx
import { runFillKrs } from "../src/workflows/fill-krs.js";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  if (i >= 0) return process.argv[i + 1];
  return undefined;
}

const write = process.argv.includes("--write");
const includeRawat = process.argv.includes("--include-rawat");
const onlyKrs = process.argv.includes("--only-krs");
const onlyConsumable = process.argv.includes("--only-consumable");
const limitRaw = arg("--limit");
const limit = limitRaw !== undefined ? Number(limitRaw) : 0;
const offsetRaw = arg("--offset");
const offset = offsetRaw !== undefined ? Number(offsetRaw) : 0;
const concRaw = arg("--concurrency");
const concurrency = concRaw !== undefined ? Number(concRaw) : 6;

await runFillKrs({
  dryRun: !write,
  onlyDischarged: !includeRawat,
  includeKrs: !onlyConsumable,
  includeConsumable: !onlyKrs,
  limit,
  offset,
  concurrency,
});
