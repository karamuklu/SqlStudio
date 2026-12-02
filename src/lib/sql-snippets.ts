export interface SqlSnippet {
  trigger: string;
  sql: string;
}

const key = "sqlstudio.snippets.v1";
const defaults: SqlSnippet[] = [{
  trigger: ".seribakiye",
  sql: "select t3.STOK_KODU,t3.SERI_NO,sum(IIF(t3.GCKOD='G',T3.MIKTAR,-t3.MIKTAR))BAKIYE from dbo.TBLSERITRA T3\ngroup by t3.STOK_KODU,t3.SERI_NO",
}];

export const validSnippetTrigger = (value: string) => /^\.[\p{L}\p{N}_-]+$/u.test(value);

export function readSqlSnippets(): SqlSnippet[] {
  const raw = localStorage.getItem(key);
  if (raw === null) return defaults;
  const items: unknown = JSON.parse(raw);
  if (!Array.isArray(items)) throw new Error("Invalid SQL snippets");
  return items.filter((item): item is SqlSnippet => item && typeof item.trigger === "string" && typeof item.sql === "string");
}

export function saveSqlSnippets(items: SqlSnippet[]) {
  localStorage.setItem(key, JSON.stringify(items));
}

export function expandSqlSnippet(line: string, items: SqlSnippet[]) {
  const trigger = line.trim();
  if (!validSnippetTrigger(trigger)) return undefined;
  const snippet = items.find((item) => item.trigger.toLowerCase() === trigger.toLowerCase());
  const indent = line.match(/^[ \t]*/)?.[0] ?? "";
  return snippet?.sql.split(/\r?\n/).map((part) => indent + part).join("\n");
}
