import schemaQuery from "./schema-export.sql?raw";
import { connectionApi } from "./connection-api";
import type { ConnectionRequest } from "../types/connections";

const sections = ["Schemas", "Tables", "Views, procedures, functions and triggers", "Primary and unique keys", "Checks", "Foreign keys", "Data types", "Indexes", "Synonyms"];

export const schemaFolders = ["DataTypes", "Indexes", "Procedures", "ScalarFunctions", "Synonyms", "TableFunctions", "Tables", "Triggers", "Views", "Schemas", "Constraints"] as const;
export type SchemaFolder = typeof schemaFolders[number];
export type SchemaFile = { folder: SchemaFolder; name: string; sql: string; missing?: boolean; label?: string; missingReason?: string };

export function safeDumpSegment(value: string, limit = 160) {
  let name = value.replace(/[^\p{L}\p{N}_.-]/gu, "_").replace(/^\.+|\.+$/g, "") || "object";
  if (/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(name)) name = "_" + name;
  const encoder = new TextEncoder();
  while (encoder.encode(name).length > limit) name = Array.from(name).slice(0, -1).join("");
  return name.replace(/\.+$/g, "") || "object";
}

const moduleFolders: Record<string, SchemaFolder> = {
  VIEW: "Views",
  SQL_STORED_PROCEDURE: "Procedures",
  CLR_STORED_PROCEDURE: "Procedures",
  REPLICATION_FILTER_PROCEDURE: "Procedures",
  SQL_SCALAR_FUNCTION: "ScalarFunctions",
  CLR_SCALAR_FUNCTION: "ScalarFunctions",
  SQL_INLINE_TABLE_VALUED_FUNCTION: "TableFunctions",
  SQL_TABLE_VALUED_FUNCTION: "TableFunctions",
  CLR_TABLE_VALUED_FUNCTION: "TableFunctions",
  SQL_TRIGGER: "Triggers",
  CLR_TRIGGER: "Triggers",
  DATABASE_TRIGGER: "Triggers",
};

function comment(text: string) {
  return text.split(/\r\n|[\r\n]/).map((line) => "-- " + line).join("\n");
}

export async function exportSchema(request: ConnectionRequest, database: string) {
  const dumpRequest = { ...request, profile: { ...request.profile, queryTimeoutSeconds: Math.max(request.profile.queryTimeoutSeconds || 0, 180) } };
  const { resultSets, message, succeeded } = await connectionApi.execute(dumpRequest, database, schemaQuery);
  if (resultSets.length !== sections.length || resultSets.some((set) => set.truncated) || !succeeded) {
    throw new Error("Şema eksiksiz okunamadı. " + message);
  }
  let missing = 0;
  const files: SchemaFile[] = [];
  const names = new Set<string>();
  const scripts = resultSets.map((set, index) => {
    const entries = set.rows.map((row) => {
      const reasonIndex = set.columns.findIndex((column) => column === "missing_reason");
      const identifiers = row.slice(0, reasonIndex >= 0 ? reasonIndex : -1);
      const label = identifiers.filter(Boolean).join(" · ");
      const reason = reasonIndex >= 0 && row[reasonIndex] ? String(row[reasonIndex]) : undefined;
      const definition = row.at(-1);
      const hasDefinition = typeof definition === "string" && Boolean(definition.trim());
      if (!hasDefinition) missing++;
      const script = hasDefinition
        ? comment(label) + "\n" + definition + "\nGO"
        : comment(label + " — definition unavailable (" + (reason ?? "unsupported object, encrypted definition, or insufficient permissions") + ")");
      const folder: SchemaFolder = index === 2
        ? moduleFolders[String(row[2])] ?? "Procedures"
        : (["Schemas", "Tables", "Procedures", "Constraints", "Constraints", "Constraints", "DataTypes", "Indexes", "Synonyms"] as const)[index];
      const stem = safeDumpSegment(identifiers.slice(0, index === 2 ? 2 : undefined).filter(Boolean).join("."));
      let name = stem + ".sql";
      for (let suffix = 2; names.has((folder + "/" + name).toLowerCase()); suffix++) {
        name = stem + "-" + suffix + ".sql";
      }
      names.add((folder + "/" + name).toLowerCase());
      files.push({ folder, name, sql: script + "\n", missing: !hasDefinition, label, missingReason: !hasDefinition ? reason : undefined });
      return script;
    });
    return [comment(sections[index]), ...entries].join("\n\n");
  });
  const sql = [
    comment("Database schema snapshot: " + database),
    comment("Review dependencies and advanced table features before using these scripts for restoration."),
    ...[0, 6, 1, 8, 2, 3, 7, 4, 5].map((index) => scripts[index]),
  ].join("\n\n") + "\n";
  const filename = safeDumpSegment(database, 100) + "-schema.sql";
  const connection = request.profile.name;
  const capturedAt = new Date().toISOString();
  const manifest = JSON.stringify({
    connection, database, capturedAt, missing, files: files.map(({ folder, name, missing, label, missingReason }) => ({ folder, name, missing, label, missingReason })),
  }, null, 2) + "\n";
  return { sql, filename, missing, files, database, connection, capturedAt, manifest };
}

export async function uploadSchema(repository: string, token: string, files: SchemaFile[], context?: { connection: string; database: string; manifest: string }) {
  const repo = repository.trim();
  if (!/^[a-z\d][a-z\d-]*\/[a-z\d_.-]+$/i.test(repo) || /\/\.{1,2}$/.test(repo)) {
    throw new Error("GitHub deposunu sahip/depo biçiminde yazın.");
  }

  async function github<T>(path: string, method = "GET", body?: unknown): Promise<T> {
    const response = await fetch("https://api.github.com/repos/" + repo + path, {
      method,
      headers: {
        Authorization: "Bearer " + token.trim(),
        Accept: "application/vnd.github+json",
        "Content-Type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(60_000),
      redirect: "error",
    });
    if (!response.ok) throw new Error("GitHub işlemi tamamlanamadı (HTTP " + response.status + "). Depo yazma iznini ve dal kurallarını kontrol edin.");
    return response.json() as Promise<T>;
  }

  const destination = await github<{ private: boolean; visibility: string; default_branch: string }>("");
  if (!destination.private || destination.visibility !== "private") throw new Error("Şema yalnızca özel GitHub deposuna gönderilebilir.");
  const branch = destination.default_branch.split("/").map(encodeURIComponent).join("/");
  const { object } = await github<{ object: { sha: string } }>("/git/ref/heads/" + branch);
  const { tree: base } = await github<{ tree: { sha: string } }>("/git/commits/" + object.sha);
  const root = ["schema-backups", ...(context ? [safeDumpSegment(context.connection, 70), safeDumpSegment(context.database, 70) + "_ddl"] : []),
    new Date().toISOString().replace(/[:.]/g, "-") + "-" + crypto.randomUUID()].join("/");
  const tree = files.map((file) => ({
    path: [root, file.folder, file.name].join("/"), mode: "100644", type: "blob", content: file.sql,
  }));
  if (context) tree.push({ path: root + "/manifest.json", mode: "100644", type: "blob", content: context.manifest });
  const encoder = new TextEncoder();
  const limit = 8 * 1024 * 1024;
  let batch: typeof tree = [];
  let size = 0;
  let treeSha = base.sha;
  async function flush() {
    if (!batch.length) return;
    const created = await github<{ sha: string }>("/git/trees", "POST", { base_tree: treeSha, tree: batch });
    treeSha = created.sha;
    batch = [];
    size = 0;
  }
  for (const entry of tree) {
    const bytes = encoder.encode(JSON.stringify(entry)).length + 1;
    if (bytes > limit) throw new Error("Bir SQL dosyası aktarım boyutunu aşıyor. Klasörlere kaydedip Git ile aktarın.");
    if (size + bytes > limit || batch.length >= 1000) await flush();
    batch.push(entry);
    size += bytes;
  }
  await flush();
  const commit = await github<{ sha: string }>("/git/commits", "POST", {
    message: "chore: export database schema", tree: treeSha, parents: [object.sha],
  });
  await github("/git/refs/heads/" + branch, "PATCH", { sha: commit.sha, force: false });
  return root;
}
