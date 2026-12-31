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
export type AliasBinding = { alias: string; source?: string; columns?: string[]; complete?: boolean };
type AliasScope = Map<string, AliasBinding>;
type ScopeVisitor = (statement: SqlToken[], scope: AliasScope) => void;
type Projection = { columns: string[]; complete: boolean; wildcards?: string[] };

function matchingParen(tokens: SqlToken[], start: number) {
  let depth = 0;
  for (let index = start; index < tokens.length; index++) {
    if (tokens[index][0] === "(") depth++;
    else if (tokens[index][0] === ")" && --depth === 0) return index;
  }
  return -1;
}

function unquote(value: string) {
  return value.startsWith("[") ? value.slice(1, -1).replaceAll("]]", "]") : value;
}

// The result names of UNION come from its first SELECT. Explicit AS aliases,
// implicit expression aliases, and simple qualified fields provide known names.
function projectedColumns(tokens: SqlToken[]): Projection {
  const columns: string[] = [];
  let complete = true;
  const wildcards: string[] = [];
  let start = 1;
  if (/^(DISTINCT|ALL)$/i.test(tokens[start]?.[0] ?? "")) start++;
  if (/^TOP$/i.test(tokens[start]?.[0] ?? "")) {
    start++;
    start = tokens[start]?.[0] === "(" ? matchingParen(tokens, start) + 1 : start + 1;
    if (/^PERCENT$/i.test(tokens[start]?.[0] ?? "")) start++;
    if (/^WITH$/i.test(tokens[start]?.[0] ?? "")) start += 2;
  }
  if (start <= 0) return { columns, complete: false };
  let depth = 0;
  let field: SqlToken[] = [];
  const addField = () => {
    const names = field.map((token) => token[0]);
    const last = names.at(-1) ?? "";
    const previous = names.at(-2) ?? "";
    const simple = names.length === 1 || (names.length >= 3 && names.every((name, index) => index % 2 ? name === "." : identifierPattern.test(name)));
    const trailingAlias = names.length > 1 && (/^AS$/i.test(previous)
      || (previous === ")" || identifierPattern.test(previous) || /^\d+$/.test(previous)) && !/^(END|NULL|THEN|ELSE|WHEN)$/i.test(last));
    const assigned = names[1] === "=" && identifierPattern.test(names[0]);
    if (names.length === 1 && last === "*") wildcards.push("");
    else if (names.length === 3 && last === "*" && previous === "." && identifierPattern.test(names[0])) wildcards.push(normalized(names[0]));
    else if (assigned) columns.push(unquote(names[0]));
    else if (identifierPattern.test(last) && (simple || trailingAlias)) columns.push(unquote(last));
    else complete = false;
    field = [];
  };
  for (let index = start; index < tokens.length; index++) {
    const word = tokens[index][0].toUpperCase();
    if (depth === 0 && ["FROM", "UNION", "INTERSECT", "EXCEPT", "WHERE", "ORDER", "GROUP", "HAVING", "OPTION"].includes(word)) break;
    if (depth === 0 && word === ",") { addField(); continue; }
    if (word === "(") depth++;
    if (word === ")") depth--;
    field.push(tokens[index]);
  }
  if (field.length) addField();
  return { columns, complete: complete && (columns.length > 0 || wildcards.length > 0), wildcards };
}

async function expandedProjection(
  query: SqlToken[], inherited: AliasScope, ctes: AliasScope, lookup: ColumnLookup,
  columnsBySource: Map<string, Promise<readonly string[]>>,
): Promise<Projection> {
  const projection = projectedColumns(query);
  if (!projection.wildcards?.length) return projection;
  let scope: AliasScope | undefined;
  await inspectQuery(query, inherited, lookup, [], columnsBySource, ctes, (arm, bindings) => {
    if (arm[0] === query[0]) scope = bindings;
  });
  const columns = [...projection.columns];
  let complete = projection.complete;
  for (const qualifier of projection.wildcards) {
    const bindings = qualifier ? [scope?.get(qualifier)] : [...(scope?.values() ?? [])].filter((binding) => inherited.get(normalized(binding.alias)) !== binding);
    if (!bindings.length) complete = false;
    for (const binding of bindings) {
      if (!binding) { complete = false; continue; }
      if (binding.columns) {
        columns.push(...binding.columns);
        complete &&= Boolean(binding.complete);
      } else if (binding.source) {
        if (!columnsBySource.has(binding.source)) columnsBySource.set(binding.source, lookup("SELECT * FROM " + binding.source + " AS " + binding.alias, binding.alias).catch(() => []));
        const fields = await columnsBySource.get(binding.source)!;
        columns.push(...fields);
        if (!fields.length) complete = false;
      } else complete = false;
    }
  }
  return { columns, complete };
}

function namedColumns(tokens: SqlToken[], start: number, end: number): string[] | undefined {
  const parts = tokens.slice(start + 1, end).map((token) => token[0]);
  if (!parts.length || parts.some((part, index) => index % 2 ? part !== "," : !identifierPattern.test(part)) || parts.length % 2 === 0) return;
  return parts.filter((_, index) => index % 2 === 0).map(unquote);
}

async function inspectQuery(
  statement: SqlToken[], inherited: AliasScope, lookup: ColumnLookup, issues: SqlDiagnostic[],
  columnsBySource: Map<string, Promise<readonly string[]>>, ctes: AliasScope = new Map(), visit?: ScopeVisitor,
) {
  if (statement[0]?.[0].toUpperCase() === "WITH") {
    const definitions = new Map(ctes);
    let index = 1;
    const pending: SqlToken[][] = [];
    while (index < statement.length) {
      const name = statement[index++]?.[0] ?? "";
      if (!identifierPattern.test(name)) return;
      let columns: string[] | undefined;
      if (statement[index]?.[0] === "(") {
        const end = matchingParen(statement, index);
        if (end < 0) return;
        columns = namedColumns(statement, index, end);
        index = end + 1;
      }
      if (statement[index++]?.[0].toUpperCase() !== "AS" || statement[index]?.[0] !== "(") return;
      const end = matchingParen(statement, index);
      if (end < 0) return;
      const query = statement.slice(index + 1, end);
      const projection = columns ? { columns, complete: true } : await expandedProjection(query, inherited, definitions, lookup, columnsBySource);
      definitions.set(normalized(name), { alias: name, ...projection });
      pending.push(query);
      index = end + 1;
      if (statement[index]?.[0] !== ",") break;
      index++;
    }
    for (const query of pending) await inspectQuery(query, inherited, lookup, issues, columnsBySource, definitions, visit);
    await inspectQuery(statement.slice(index), inherited, lookup, issues, columnsBySource, definitions, visit);
    return;
  }
  let depth = 0;
  let start = 0;
  const arms: SqlToken[][] = [];
  for (let index = 0; index < statement.length; index++) {
    const word = statement[index][0].toUpperCase();
    if (word === "(") depth++;
    if (word === ")") depth--;
    if (depth === 0 && ["UNION", "INTERSECT", "EXCEPT"].includes(word)) {
      arms.push(statement.slice(start, index));
      if (statement[index + 1]?.[0].toUpperCase() === "ALL") index++;
      start = index + 1;
    }
  }
  arms.push(statement.slice(start));
  for (const arm of arms) await inspectSelect(arm, inherited, lookup, issues, columnsBySource, ctes, visit);
}

// Analyze nested SELECTs independently. Correlated subqueries inherit their enclosing
// scope; a derived table in FROM/JOIN cannot see aliases in that same FROM clause.
async function inspectSelect(
  statement: SqlToken[],
  inherited: AliasScope,
  lookup: ColumnLookup,
  issues: SqlDiagnostic[],
  columnsBySource: Map<string, Promise<readonly string[]>>,
  ctes: AliasScope,
  visit?: ScopeVisitor,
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
  const unsupported = ["APPLY", "PIVOT", "UNPIVOT", "INTO"];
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
    let projection: Projection | undefined;
    const child = children.get(start);
    if (child) {
      child.derived = true;
      end = child.end;
      projection = await expandedProjection(statement.slice(start + 1, end), inherited, ctes, lookup, columnsBySource);
    } else {
      if (!identifierPattern.test(statement[end]?.[0] ?? "")) { sourceValid = false; break; }
      while (words[end + 1] === "." && identifierPattern.test(statement[end + 2]?.[0] ?? "")) end += 2;
      if (words[end + 1] === ".") { sourceValid = false; break; }
      alias = statement[end][0];
      const cte = end === start ? ctes.get(normalized(alias)) : undefined;
      if (cte?.columns) projection = { columns: cte.columns, complete: Boolean(cte.complete) };
      else if (end - start <= 2 && !alias.startsWith("#")) source = statement.slice(start, end + 1).map((token) => token[0]).join("");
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
    if (child && words[end + 1] === "(") {
      const closing = parentheses.get(end + 1)!;
      const columns = namedColumns(statement, end + 1, closing);
      if (columns) projection = { columns, complete: true };
      end = closing;
    }
    for (let position = start; position <= end; position++) sourceTokens.add(position);
    local.set(normalized(alias), { alias, source, ...projection });
    index = end;
  }
  if (!sourceValid) return;
  const scope: AliasScope = new Map([...inherited, ...local]);
  visit?.(statement, scope);
  const checks: Promise<void>[] = [];
  for (let index = 0; index + 2 < words.length; index++) {
    if (visit || nestedTokens.has(index) || sourceTokens.has(index) || words[index + 1] !== "."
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
    if (column === "*") continue;
    if (binding.columns) {
      if (binding.complete && !binding.columns.some((name) => name.toUpperCase() === normalized(column))) issues.push({ offset, length, message: "Bu alt sorguda kolon bulunamadı: " + column });
      continue;
    }
    if (!binding.source) continue;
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
    checks.push(inspectQuery(statement.slice(start + 1, child.end), child.derived ? inherited : scope, lookup, issues, columnsBySource, ctes, visit));
  }
  await Promise.all(checks);
}

async function analyzeSql(sql: string, lookup: ColumnLookup, visit?: ScopeVisitor): Promise<SqlDiagnostic[]> {
  const issues: SqlDiagnostic[] = [];
  const tokenPattern = new RegExp(String.raw`--[^\r\n]*|/\*[\s\S]*?\*/|N?'(?:''|[^'])*'|"(?:""|[^"])*"|` + identifier + String.raw`|\d+(?:\.\d+)?(?:e[+-]?\d+)?|[^\s]`, "giu");
  const tokens = [...sql.matchAll(tokenPattern)].filter((token) => !token[0].startsWith("--") && !token[0].startsWith("/*")) as SqlToken[];
  const groups: SqlToken[][] = [];
  let group: SqlToken[] = [];
  let depth = 0;
  let caseDepth = 0;
  let hasSelect = false;
  const statementStarts = new Set(["INSERT", "UPDATE", "DELETE", "MERGE", "EXEC", "EXECUTE", "DECLARE", "SET", "IF", "WHILE", "BEGIN", "END", "ELSE", "RETURN", "PRINT", "THROW"]);
  for (const token of tokens) {
    const word = token[0].toUpperCase();
    const previous = group.at(-1)?.[0].toUpperCase();
    const topLevel = depth === 0 && caseDepth === 0;
    const lineStart = word === "GO" ? sql.lastIndexOf("\n", token.index - 1) + 1 : 0;
    const lineEnd = word === "GO" ? sql.indexOf("\n", token.index) : 0;
    const go = word === "GO" && /^[ \t]*GO(?:[ \t]+\d+)?[ \t]*(?:--[^\r\n]*)?\r?$/i.test(
      sql.slice(lineStart, lineEnd === -1 ? sql.length : lineEnd),
    );
    const delimiter = topLevel && (word === ";" || go);
    const newSelect = topLevel && word === "SELECT" && hasSelect
      && !["UNION", "ALL", "INTERSECT", "EXCEPT"].includes(previous ?? "");
    if (delimiter || newSelect || (topLevel && statementStarts.has(word) && previous !== "FOR")) {
      if (group.length) groups.push(group);
      group = [];
      hasSelect = false;
      if (delimiter) continue;
    }
    if (group.length || (topLevel && (word === "SELECT" || word === "WITH"))) group.push(token);
    if (depth === 0 && word === "SELECT") hasSelect = true;
    if (word === "(") depth++;
    if (word === ")" && depth > 0) depth--;
    if (word === "CASE") caseDepth++;
    if (word === "END" && caseDepth > 0) caseDepth--;
  }
  groups.push(group);
  const columnsBySource = new Map<string, Promise<readonly string[]>>();
  for (const statement of groups) {
    if (!["SELECT", "WITH"].includes(statement[0]?.[0].toUpperCase())) continue;
    const raw = sql.slice(statement[0].index, statement.at(-1)!.index + statement.at(-1)![0].length);
    if (raw.includes('"') || /\/\*[\s\S]*\/\*/.test(raw)) continue;
    const syntax = sqlDiagnostics(raw);
    if (syntax.length && (!visit || syntax.some((issue) => raw[issue.offset] !== "("))) continue;
    if (syntax.length) {
      const end = statement.at(-1)!.index + statement.at(-1)![0].length;
      const closing = Object.assign([")"], { index: end }) as SqlToken;
      statement.push(...syntax.map(() => closing));
    }
    await inspectQuery(statement, new Map(), lookup, issues, columnsBySource, new Map(), visit);
  }
  return issues.sort((a, b) => a.offset - b.offset);
}

export function sqlNameDiagnostics(sql: string, lookup: ColumnLookup): Promise<SqlDiagnostic[]> {
  return analyzeSql(sql, lookup);
}

export async function sqlScopedAliases(sql: string, offset: number, lookup: ColumnLookup = async () => []): Promise<AliasScope | undefined> {
  let selected: AliasScope | undefined;
  let smallest = Infinity;
  await analyzeSql(sql, lookup, (statement, scope) => {
    const start = statement[0].index;
    const end = statement.at(-1)!.index + statement.at(-1)![0].length;
    if (start <= offset && offset <= end && end - start < smallest) {
      smallest = end - start;
      selected = scope;
    }
  });
  return selected;
}
