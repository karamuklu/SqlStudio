import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";

const base = process.platform === "win32" ? process.env.APPDATA
  : process.platform === "darwin" ? join(homedir(), "Library", "Application Support")
    : process.env.XDG_DATA_HOME || join(homedir(), ".local", "share");
const directory = process.env.SQLSTUDIO_MCP_DIR || (base && join(base, "com.karamuklu.sqlstudio", "mcp"));
const protocolVersion = "2025-06-18";
const properties = {
  connection: { type: "string", minLength: 1, maxLength: 200, description: "Exact name of the active SqlStudio connection." },
  database: { type: "string", minLength: 1, maxLength: 128, description: "Exact name of the active SqlStudio database." },
  reason: { type: "string", minLength: 1, maxLength: 500, description: "Brief explanation to show in the approval dialog." },
  sql: { type: "string", minLength: 1, maxLength: 16000, description: "One SQL Server SELECT or WITH … SELECT query." },
};
const tool = {
  name: "request_select",
  description: "Ask the user to approve one read-only SQL Server query in their local SqlStudio application. Results are returned only after approval. Use only for the connection and database requested by the user.",
  inputSchema: { type: "object", properties, required: Object.keys(properties), additionalProperties: false },
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
};
const format = (value, isError = false) => ({
  content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value) }],
  ...(isError ? { isError: true } : {}),
});
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
const error = (id, code, message) => send({ id, error: { code, message } });

let active;
let initialized = false;

async function requestSelect(args, controller) {
  if (!directory) throw new Error("SqlStudio uygulama veri klasörü bulunamadı.");
  if (!args || Object.keys(args).length !== Object.keys(properties).length || Object.entries(properties).some(([key, rule]) =>
    typeof args[key] !== "string" || !args[key].trim() || args[key].length > rule.maxLength)) {
    throw new Error("Bağlantı, veritabanı, gerekçe ve tek SELECT sorgusu gerekli.");
  }
  const id = randomBytes(16).toString("hex");
  const request = join(directory, id + ".request");
  const response = join(directory, id + ".response");
  const temp = join(directory, id + ".request-tmp");
  try {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const createdAt = Date.now();
    const payload = JSON.stringify({ ...args, id, createdAt });
    if (Buffer.byteLength(payload) > 48_000) throw new Error("MCP isteği çok büyük.");
    await writeFile(temp, payload, { flag: "wx", mode: 0o600 });
    if (controller.signal.aborted) throw new Error("Sorgu isteği iptal edildi.");
    await rename(temp, request);
    while (Date.now() - createdAt < 100_000 && !controller.signal.aborted) {
      try {
        const result = JSON.parse(await readFile(response, "utf8"));
        return result.error ? format(result.error, true) : format(result.result);
      } catch (cause) {
        if (cause.code !== "ENOENT") throw cause;
      }
      await delay(250, undefined, { signal: controller.signal });
    }
    throw new Error("SqlStudio yanıt vermedi. Uygulamayı aç, MCP’yi etkinleştir ve onay isteğini kontrol et.");
  } finally {
    await Promise.allSettled([request, temp, response].map((path) => rm(path, { force: true })));
  }
}

async function handle(message) {
  if (!message || message.jsonrpc !== "2.0" || typeof message.method !== "string") {
    return error(message?.id ?? null, -32600, "Invalid request");
  }
  const { method, params, id } = message;
  if (id === undefined) {
    if (method === "notifications/cancelled" && active?.id === params?.requestId) active.controller.abort();
    return;
  }
  if (method === "initialize") {
    initialized = true;
    return send({ id, result: {
      protocolVersion: ["2025-03-26", protocolVersion, "2025-11-25"].includes(params?.protocolVersion) ? params.protocolVersion : protocolVersion,
      capabilities: { tools: {} },
      serverInfo: { name: "sqlstudio", version: "1.0.0" },
      instructions: "Open SqlStudio, select the requested connection/database, and enable MCP. Each request needs individual approval in SqlStudio.",
    } });
  }
  if (method === "ping") return send({ id, result: {} });
  if (!initialized) return error(id, -32002, "Initialize first");
  if (method === "tools/list") return send({ id, result: { tools: [tool] } });
  if (method !== "tools/call") return error(id, -32601, "Method not found");
  if (params?.name !== tool.name) return error(id, -32602, "Unknown tool");
  if (active) return send({ id, result: format("Önce bekleyen SqlStudio isteğini tamamla.", true) });

  const controller = new AbortController();
  active = { id, controller };
  try {
    const result = await requestSelect(params.arguments, controller);
    if (!controller.signal.aborted) send({ id, result });
  } catch (cause) {
    if (!controller.signal.aborted) send({ id, result: format(cause.message, true) });
  } finally {
    active = undefined;
  }
}

const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
input.on("line", (line) => {
  if (!line.trim()) return;
  try {
    void handle(JSON.parse(line));
  } catch {
    error(null, -32700, "Parse error");
  }
});
input.on("close", () => active?.controller.abort());
