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

type SqlToken = RegExpMatchArray & { index: number };
type AliasBinding = { alias: string; source?: string };
type AliasScope = Map<string, AliasBinding>;

// Analyze nested SELECTs independently. Correlated subqueries inherit their enclosing
// scope; a derived table in FROM/JOIN cannot see aliases in that same FROM clause.
async function inspectSelect(
  statement: SqlToken[],
  inherited: AliasScope,
  lookup: ColumnLookup,
  issues: SqlDiagnostic[],
  columnsBySource: Map<string, Promise<readonly string[]>>,
) {
  const words = statement.map((token) => token[0].toUpperCase());
  if (words[0] !== "SELECT") return;
  const parentheses = new Map<number, number>();
  const stack: number[] = [];
  for (let index = 0; index < words.length; index++) {
    if (words[index] === "(") stack.push(index);
    if (words[index] === ")") {
      const opening = stack.pop();
      if (opening === undefined) return;
      parentheses.set(opening, index);
    }
  }
  if (stack.length) return;

  const children = new Map<number, { end: number; derived: boolean }>();
  const nestedTokens = new Set<number>();
  for (let index = 0; index < words.length; index++) {
    if (words[index] !== "(" || words[index + 1] !== "SELECT") continue;
    const end = parentheses.get(index)!;
    children.set(index, { end, derived: false });
    for (let position = index + 1; position < end; position++) nestedTokens.add(position);
    index = end;
  }
  const unsupported = ["APPLY", "UNION", "INTERSECT", "EXCEPT", "PIVOT", "UNPIVOT", "INTO"];
  if (words.some((word, index) => !nestedTokens.has(index) && (unsupported.includes(word) || (word === "SELECT" && index !== 0)))) return;

  const local: AliasScope = new Map();
  const sourceTokens = new Set<number>();
  let sourceValid = true;
  let inFrom = false;
  let seenFrom = false;
  for (let index = 1; index < words.length; index++) {
    const word = words[index];
    if (word === "(") {
      index = parentheses.get(index)!;
      continue;
    }
    if (["WHERE", "GROUP", "ORDER", "HAVING", "OPTION", "FOR"].includes(word)) inFrom = false;
    if (word === "FROM" && seenFrom) continue;
    if (word !== "FROM" && !(inFrom && (word === "JOIN" || word === ","))) continue;
    if (word === "FROM") seenFrom = true;
    inFrom = true;
    const start = index + 1;
    let end = start;
    let alias: string | undefined;
    let source: string | undefined;
    const child = children.get(start);
    if (child) {
      child.derived = true;
      end = child.end;
    } else {
      if (!identifierPattern.test(statement[end]?.[0] ?? "")) { sourceValid = false; break; }
      while (words[end + 1] === "." && identifierPattern.test(statement[end + 2]?.[0] ?? "")) end += 2;
      if (words[end + 1] === ".") { sourceValid = false; break; }
      alias = statement[end][0];
      if (end - start <= 2 && !alias.startsWith("#")) source = statement.slice(start, end + 1).map((token) => token[0]).join("");
      if (words[end + 1] === "(") {
        end = parentheses.get(end + 1)!;
        source = undefined; // table-valued function or legacy table hint
      }
    }
    let next = end + 1;
    const explicitAs = words[next] === "AS";
    if (explicitAs) next++;
    if (identifierPattern.test(statement[next]?.[0] ?? "") && !clauseWords.has(words[next])) {
      alias = statement[next][0];
      end = next;
    } else if (explicitAs || !alias) { sourceValid = false; break; }
    if (child && words[end + 1] === "(") end = parentheses.get(end + 1)!;
    for (let position = start; position <= end; position++) sourceTokens.add(position);
    local.set(normalized(alias), { alias, source });
    index = end;
  }
  if (!sourceValid) return;
  const scope: AliasScope = new Map([...inherited, ...local]);
  const checks: Promise<void>[] = [];
  for (let index = 0; index + 2 < words.length; index++) {
    if (nestedTokens.has(index) || sourceTokens.has(index) || words[index + 1] !== "."
      || words[index - 1] === "." || words[index + 3] === "." || words[index + 3] === "(") continue;
    const qualifier = statement[index][0];
    const column = statement[index + 2][0];
    if (!identifierPattern.test(qualifier) || (!identifierPattern.test(column) && column !== "*") || words[index - 1] === "@") continue;
    const binding = scope.get(normalized(qualifier));
    const offset = statement[index].index;
    const length = statement[index + 2].index + column.length - offset;
    if (!binding) {
      issues.push({ offset, length, message: "Tanımsız tablo alias'ı: " + qualifier });
      continue;
    }
    if (column === "*" || !binding.source) continue;
    const key = binding.source;
    if (!columnsBySource.has(key)) {
      columnsBySource.set(key, lookup("SELECT * FROM " + binding.source + " AS " + binding.alias, binding.alias).catch(() => []));
    }
    checks.push(columnsBySource.get(key)!.then((columns) => {
      if (columns.length && !columns.some((name) => name.toUpperCase() === normalized(column))) {
        issues.push({ offset, length, message: "Bu tabloda kolon bulunamadı: " + column });
      }
    }));
  }
  for (const [start, child] of children) {
    checks.push(inspectSelect(statement.slice(start + 1, child.end), child.derived ? inherited : scope, lookup, issues, columnsBySource));
  }
  await Promise.all(checks);
}

export async function sqlNameDiagnostics(sql: string, lookup: ColumnLookup): Promise<SqlDiagnostic[]> {
  const issues: SqlDiagnostic[] = [];
  const tokenPattern = new RegExp(String.raw`--[^\r\n]*|/\*[\s\S]*?\*/|N?'(?:''|[^'])*'|"(?:""|[^"])*"|` + identifier + String.raw`|[^\s]`, "giu");
  const tokens = [...sql.matchAll(tokenPattern)].filter((token) => !token[0].startsWith("--") && !token[0].startsWith("/*")) as SqlToken[];
  const groups: SqlToken[][] = [];
  let group: SqlToken[] = [];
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
  const columnsBySource = new Map<string, Promise<readonly string[]>>();
  for (const statement of groups) {
    if (statement[0]?.[0].toUpperCase() !== "SELECT") continue;
    const raw = sql.slice(statement[0].index, statement.at(-1)!.index + statement.at(-1)![0].length);
    if (raw.includes('"') || /\/\*[\s\S]*\/\*/.test(raw) || sqlDiagnostics(raw).length) continue;
    await inspectSelect(statement, new Map(), lookup, issues, columnsBySource);
  }
  return issues.sort((a, b) => a.offset - b.offset);
}
