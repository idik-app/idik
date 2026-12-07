#!/usr/bin/env tsx
import { startBotUiServer } from "../src/ui/server.js";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  if (i >= 0) return process.argv[i + 1];
  return undefined;
}

const portRaw = arg("--port");
const port = portRaw ? Number(portRaw) : 3939;
const noOpen = process.argv.includes("--no-open");
const watchLogPath = arg("--watch-log");

await startBotUiServer({
  port: Number.isFinite(port) && port > 0 ? port : 3939,
  openBrowser: !noOpen,
  watchLogPath,
});
