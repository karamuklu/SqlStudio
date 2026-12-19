interface SqlDiagnostic {
  offset: number;
  length: number;
  message: string;
}

// Check delimiters locally without assuming a server dialect feature is invalid.
export function sqlDiagnostics(sql: string): SqlDiagnostic[] {
  const issues: SqlDiagnostic[] = [];
  const parens: number[] = [];
  const comments: number[] = [];
  let quote: { end: string; offset: number } | undefined;
  const tokens = /\/\*|\*\/|--|\r\n|[\r\n()[\]'"]/g;
  let lineComment = false;
  for (let match = tokens.exec(sql); match; match = tokens.exec(sql)) {
    const token = match[0];
    const offset = match.index;
    if (lineComment) {
      if (/^[\r\n]/.test(token)) lineComment = false;
      continue;
    }
    if (quote) {
      if (token === quote.end) {
        if (sql[offset + 1] === token) tokens.lastIndex = offset + 2;
        else quote = undefined;
      }
      continue;
    }
    if (token === "/*") comments.push(offset);
    else if (comments.length) {
      if (token === "*/") comments.pop();
    } else if (token === "--") lineComment = true;
    else if (token === "'" || token === '"' || token === "[") quote = { end: token === "[" ? "]" : token, offset };
    else if (token === "(") parens.push(offset);
    else if (token === ")" && parens.pop() === undefined) issues.push({ offset, length: 1, message: "Bu kapanış parantezinin karşılığı yok." });
  }
  if (quote) issues.push({ offset: quote.offset, length: 1, message: "Metin veya tanımlayıcı kapatılmadı." });
  if (comments.length) issues.push({ offset: comments[0], length: 2, message: "Blok yorum kapatılmadı." });
  if (!quote && !comments.length) for (const offset of parens) {
    issues.push({ offset, length: 1, message: "Kapanış parantezi eksik." });
  }
  return issues;
}

type ColumnLookup = (statement: string, alias: string) => Promise<readonly string[]>;
const identifier = String.raw`(?:\[(?:\]\]|[^\]])*\]|[\p{L}_#][\p{L}\p{M}\p{N}_$#]*)`;
const identifierPattern = new RegExp("^" + identifier + "$", "u");
const normalized = (value: string) => value.replace(/^\[|\]$/g, "").replaceAll("]]", "]").toUpperCase();
const clauseWords = new Set(["WHERE", "JOIN", "INNER", "LEFT", "RIGHT", "FULL", "CROSS", "OUTER", "ON", "WITH", "GROUP", "ORDER", "HAVING", "OPTION", "FOR", "OFFSET", "FETCH", "UNION", "INTERSECT", "EXCEPT"]);

// Analyze flat SELECT statements only. Complex scopes and incomplete sources
// must not produce misleading name errors while the user is editing.
export async function sqlNameDiagnostics(sql: string, lookup: ColumnLookup): Promise<SqlDiagnostic[]> {
  const issues: SqlDiagnostic[] = [];
  const tokenPattern = new RegExp(String.raw`--[^\r\n]*|/\*[\s\S]*?\*/|N?'(?:''|[^'])*'|"(?:""|[^"])*"|` + identifier + String.raw`|[^\s]`, "giu");
  const tokens = [...sql.matchAll(tokenPattern)].filter((token) => !token[0].startsWith("--") && !token[0].startsWith("/*"));
  const groups: typeof tokens[] = [];
  let group: typeof tokens = [];
  let depth = 0;
  for (const token of tokens) {
    const word = token[0].toUpperCase();
    if (depth === 0 && (word === ";" || word === "GO" || (word === "SELECT" && group.length && /\r?\n[ \t]*\r?\n/.test(sql.slice(group.at(-1)!.index + group.at(-1)![0].length, token.index))))) {
      groups.push(group);
      group = [];
      if (word !== "SELECT") continue;
    }
    group.push(token);
    if (word === "(") depth++;
    if (word === ")") depth--;
  }
  groups.push(group);
  for (const statement of groups) {
    const words = statement.map((token) => token[0].toUpperCase());
    if (words[0] !== "SELECT" || words.filter((word) => word === "SELECT").length !== 1
      || words.some((word) => ["APPLY", "UNION", "INTERSECT", "EXCEPT", "PIVOT", "UNPIVOT", "INTO"].includes(word))) continue;
    const raw = sql.slice(statement[0].index, statement.at(-1)!.index + statement.at(-1)![0].length);
    if (raw.includes('"') || /\/\*[\s\S]*\/\*/.test(raw) || sqlDiagnostics(raw).length) continue;
    const aliases = new Map<string, string>();
    const sourceTokens = new Set<number>();
    let sourceValid = true;
    let sourceDepth = 0;
    let inFrom = false;
    for (let index = 0; index < words.length; index++) {
      const word = words[index];
      if (word === "(") sourceDepth++;
      if (word === ")") sourceDepth--;
      if (sourceDepth !== 0) continue;
      if (["WHERE", "GROUP", "ORDER", "HAVING", "OPTION", "FOR"].includes(word)) inFrom = false;
      if (inFrom && word === ",") { sourceValid = false; break; }
      if (word !== "FROM" && word !== "JOIN") continue;
      inFrom = true;
      let end = index + 1;
      if (!identifierPattern.test(statement[end]?.[0] ?? "")) { sourceValid = false; break; }
      while (words[end + 1] === "." && identifierPattern.test(statement[end + 2]?.[0] ?? "")) end += 2;
      if (end - index > 3 || words[end + 1] === "." || words[end + 1] === "(") { sourceValid = false; break; }
      let alias = statement[end][0];
      let next = end + 1;
      if (words[next] === "AS") next++;
      if (identifierPattern.test(statement[next]?.[0] ?? "") && !clauseWords.has(words[next])) {
        alias = statement[next][0];
        end = next;
      } else if (words[end + 1] === "AS") { sourceValid = false; break; }
      for (let position = index + 1; position <= end; position++) sourceTokens.add(position);
      aliases.set(normalized(alias), alias);
      index = end;
    }
    if (!sourceValid || !aliases.size) continue;
    const columnsByAlias = new Map<string, Promise<readonly string[]>>();
    const columnChecks: Promise<void>[] = [];
    const clean = statement.map((token) => /^(?:N)?'/i.test(token[0]) ? "0" : token[0]).join(" ");
    for (let index = 0; index + 2 < words.length; index++) {
      if (sourceTokens.has(index) || words[index + 1] !== "." || words[index - 1] === "." || words[index + 3] === "." || words[index + 3] === "(") continue;
      const qualifier = statement[index][0];
      const column = statement[index + 2][0];
      if (!identifierPattern.test(qualifier) || (!identifierPattern.test(column) && column !== "*") || words[index - 1] === "@") continue;
      const alias = normalized(qualifier);
      const offset = statement[index].index;
      const length = statement[index + 2].index + column.length - offset;
      if (!aliases.has(alias)) {
        issues.push({ offset, length, message: "Tanımsız tablo alias'ı: " + qualifier });
        continue;
      }
      if (column === "*") continue;
      if (!columnsByAlias.has(alias)) columnsByAlias.set(alias, lookup(clean, aliases.get(alias)!).catch(() => []));
      columnChecks.push(columnsByAlias.get(alias)!.then((columns) => {
        if (columns.length && !columns.some((name) => name.toUpperCase() === normalized(column))) {
          issues.push({ offset, length, message: "Bu tabloda kolon bulunamadı: " + column });
        }
      }));
    }
    await Promise.all(columnChecks);
  }
  return issues.sort((a, b) => a.offset - b.offset);
}
