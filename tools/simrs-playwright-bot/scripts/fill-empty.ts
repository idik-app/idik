#!/usr/bin/env tsx
import { runFillEmpty } from "../src/workflows/fill-empty.js";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  if (i >= 0) return process.argv[i + 1];
  return undefined;
}

const write = process.argv.includes("--write");
const limitRaw = arg("--limit");
const limit = limitRaw !== undefined ? Number(limitRaw) : 0;
const offsetRaw = arg("--offset");
const offset = offsetRaw !== undefined ? Number(offsetRaw) : 0;
const concRaw = arg("--concurrency");
const concurrency = concRaw !== undefined ? Number(concRaw) : 5;

await runFillEmpty({ dryRun: !write, limit, offset, concurrency });
