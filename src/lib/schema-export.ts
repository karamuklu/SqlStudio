import schemaQuery from "./schema-export.sql?raw";
import { connectionApi } from "./connection-api";
import type { ConnectionRequest } from "../types/connections";

const sections = ["Schemas", "Tables", "Views, procedures, functions and triggers", "Primary and unique keys", "Checks", "Foreign keys"];

function comment(text: string) {
  return text.split(/\r\n|[\r\n]/).map((line) => "-- " + line).join("\n");
}

export async function exportSchema(request: ConnectionRequest, database: string) {
  const { resultSets, message, succeeded } = await connectionApi.execute(request, database, schemaQuery);
  if (resultSets.length !== sections.length || resultSets.some((set) => set.truncated) || !succeeded) {
    throw new Error("Şema eksiksiz okunamadı. " + message);
  }
  let missing = 0;
  const scripts = resultSets.map((set, index) => {
    const entries = set.rows.map((row) => {
      const label = row.slice(0, -1).filter(Boolean).join(" · ");
      const definition = row.at(-1);
      if (typeof definition === "string" && definition.trim()) return comment(label) + "\n" + definition + "\nGO";
      missing++;
      return comment(label + " — definition unavailable (encrypted, CLR, or insufficient permissions)");
    });
    return [comment(sections[index]), ...entries].join("\n\n");
  });
  const sql = [
    comment("Database schema snapshot: " + database),
    comment("Review dependencies and advanced table features before using these scripts for restoration."),
    ...scripts,
  ].join("\n\n") + "\n";
  const filename = (database.replace(/[^\p{L}\p{N}_.-]/gu, "_").slice(0, 80) || "database") + "-schema.sql";
  return { sql, filename, missing };
}

export async function uploadSchema(repository: string, token: string, sql: string, filename: string) {
  const repo = repository.trim();
  if (!/^[a-z\d][a-z\d-]*\/[a-z\d_.-]+$/i.test(repo) || /\/\.{1,2}$/.test(repo)) {
    throw new Error("GitHub deposunu sahip/depo biçiminde yazın.");
  }
  const url = "https://api.github.com/repos/" + repo;
  const headers = { Authorization: "Bearer " + token.trim(), Accept: "application/vnd.github+json" };
  const signal = AbortSignal.timeout(30_000);
  const metadata = await fetch(url, { headers, signal, redirect: "error" });
  if (!metadata.ok) throw new Error("GitHub deposu okunamadı (HTTP " + metadata.status + ").");
  const destination = await metadata.json() as { private?: boolean; visibility?: string };
  if (destination.private !== true || destination.visibility !== "private") throw new Error("Şema yalnızca özel GitHub deposuna gönderilebilir.");

  const bytes = new TextEncoder().encode(sql);
  if (bytes.length > 20 * 1024 * 1024) throw new Error("Şema 20 MB sınırını aşıyor. SQL dosyasını indirerek aktarın.");
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const path = "schema-backups/" + stamp + "-" + crypto.randomUUID() + "-" + encodeURIComponent(filename);
  const upload = await fetch(url + "/contents/" + path, {
    method: "PUT", headers: { ...headers, "Content-Type": "application/json" }, signal, redirect: "error",
    body: JSON.stringify({ message: "chore: export database schema", content: btoa(binary) }),
  });
  if (!upload.ok) throw new Error("GitHub aktarımı tamamlanamadı (HTTP " + upload.status + "). Depo için Contents yazma iznini ve dal kurallarını kontrol edin.");
}
