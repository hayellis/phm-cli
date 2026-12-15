#!/usr/bin/env node
// Serves a local webpage for exploring the PHM data model: the diagram and entity notes from
// docs/data-model.md, plus a read-only "live data" panel that calls the API with your cached login.
//
//   mise run explore                 # http://127.0.0.1:4173
//   mise run explore -- --port 8080 --condo <id>
//
// Only GET requests under /api/condominium/{condo}/ are proxied, the server listens on 127.0.0.1
// only, and personal identity numbers and door codes are redacted before anything reaches the page.
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, styleText } from "node:util";
import { PhmApiError } from "../src/api/client.js";
import { isAllowedApiPath } from "../src/api/paths.js";
import { PhmAuthError } from "../src/auth/errors.js";
import { createContext, resolveCondominiumId } from "../src/context.js";
import { redactSensitive } from "../src/redact.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { values: args } = parseArgs({
  options: { port: { type: "string", default: "4173" }, condo: { type: "string" } },
});
const port = Number(args.port);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`Invalid --port '${args.port}'.`);

const ctx = createContext();
const condominiumId = await resolveCondominiumId(ctx, args.condo ? Number(args.condo) : undefined);

function send(res: ServerResponse, status: number, type: string, body: string): void {
  res.writeHead(status, {
    "Content-Type": `${type}; charset=utf-8`,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(body);
}

async function proxy(apiPath: string, res: ServerResponse): Promise<void> {
  if (!isAllowedApiPath(apiPath)) return send(res, 400, "application/json", JSON.stringify({ error: "Invalid path." }));
  try {
    const response = await ctx.client.request(`/api/condominium/${condominiumId}/${apiPath}`, { method: "GET" });
    const text = await response.text();
    let body: unknown = text;
    try {
      body = redactSensitive(JSON.parse(text));
    } catch {
      // not JSON: pass the text through
    }
    send(res, 200, "application/json", JSON.stringify({ status: response.status, body }));
  } catch (err) {
    const status = err instanceof PhmAuthError ? 401 : err instanceof PhmApiError ? 502 : 500;
    send(res, status, "application/json", JSON.stringify({ error: (err as Error).message }));
  }
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  // Refuse other Host headers so a malicious site can't reach this server through DNS rebinding.
  const host = req.headers.host ?? "";
  if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return send(res, 403, "text/plain", "Forbidden host.");
  if (req.method !== "GET") return send(res, 405, "text/plain", "Only GET is supported.");

  const url = new URL(req.url ?? "/", `http://${host}`);
  if (url.pathname === "/") return send(res, 200, "text/html", await readFile(path.join(root, "scripts/explore.html"), "utf8"));
  if (url.pathname === "/model.md") return send(res, 200, "text/markdown", await readFile(path.join(root, "docs/data-model.md"), "utf8"));
  if (url.pathname === "/info") return send(res, 200, "application/json", JSON.stringify({ condominiumId }));
  if (url.pathname === "/api") return proxy(url.searchParams.get("path") ?? "", res);
  send(res, 404, "text/plain", "Not found.");
}

createServer((req, res) => {
  handle(req, res).catch((err: unknown) => send(res, 500, "text/plain", String(err)));
}).listen(port, "127.0.0.1", () => {
  console.log(`Exploring condominium ${condominiumId} at ${styleText("cyan", `http://127.0.0.1:${port}`)} (Ctrl-C to stop)`);
});
