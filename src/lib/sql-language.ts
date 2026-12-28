import { sqlScopedAliases } from "./sql-diagnostics";
import type { Monaco } from "@monaco-editor/react";

export interface SqlObjectMetadata {
  schema: string;
  name: string;
  kind: "table" | "view" | "procedure" | "function";
  columns?: string[];
}

type MetadataResolver = () => SqlObjectMetadata[];
type ColumnResolver = (object: SqlObjectMetadata) => Promise<string[]>;

let metadataResolver: MetadataResolver = () => [];
let columnResolver: ColumnResolver = async (object) => object.columns ?? [];

export function configureSqlMetadata(resolveMetadata: MetadataResolver, resolveColumns: ColumnResolver) {
  metadataResolver = resolveMetadata;
  columnResolver = resolveColumns;
}

const sqlKeywords = [
  "SELECT", "FROM", "WHERE", "JOIN", "LEFT JOIN", "RIGHT JOIN", "INNER JOIN", "FULL JOIN",
  "ON", "AS", "GROUP BY", "ORDER BY", "HAVING", "TOP", "DISTINCT", "INSERT INTO", "UPDATE",
  "DELETE", "VALUES", "SET", "AND", "OR", "NOT", "NULL", "IS NULL", "IS NOT NULL", "CASE",
  "WHEN", "THEN", "ELSE", "END", "WITH", "UNION ALL", "EXEC", "BEGIN", "COMMIT", "ROLLBACK",
];

const reservedAliases = new Set(sqlKeywords.flatMap((keyword) => keyword.split(" ")));
const sqlServerTypes = [
  "bigint", "binary", "bit", "char", "date", "datetime", "datetime2", "datetimeoffset", "decimal",
  "float", "int", "money", "nchar", "numeric", "nvarchar", "real", "smalldatetime", "smallint",
  "smallmoney", "sql_variant", "time", "tinyint", "uniqueidentifier", "varbinary", "varchar", "xml",
];
const aliasIdentifier = String.raw`(?:\[(?:[^\]]|\]\])*\]|[\p{L}_#][\p{L}\p{M}\p{N}_$#]*)`;
const identifier = aliasIdentifier + String.raw`(?:\s*\.\s*` + aliasIdentifier + ")*";
const unquoteIdentifier = (value: string) => value.startsWith("[") ? value.slice(1, -1).replaceAll("]]", "]") : value;
const identifierParts = (value: string) => (value.match(new RegExp(aliasIdentifier, "gu")) ?? []).map(unquoteIdentifier);

export function sqlParameterTarget(database: string, name: string) {
  if (!new RegExp("^" + identifier + "$", "u").test(name)) return;
  const parts = identifierParts(name);
  if (parts.length > 3) return;
  const target = parts.length === 3 ? parts[0] : database;
  return { database: target, identifier: parts.slice(-2).map((part) => "[" + part.replaceAll("]", "]]") + "]").join(".") };
}

export function formatSqlIdentifier(value: string) {
  return /^[A-Za-z_#][A-Za-z0-9_$#]*$/.test(value) && !reservedAliases.has(value.toUpperCase())
    ? value
    : "[" + value.replaceAll("]", "]]") + "]";
}

const normalizeCompletionName = (value: string) => value
  .normalize("NFKD")
  .toLocaleLowerCase("tr")
  .replace(/ı/g, "i")
  .replace(/[^\p{L}\p{N}]/gu, "");

export function rankSqlCompletions<T>(items: readonly T[], query: string, getName: (item: T) => string): T[] {
  const needle = normalizeCompletionName(query);
  return items.flatMap((item) => {
    const name = getName(item);
    const normalized = normalizeCompletionName(name);
    const quality = !needle ? 0 : normalized === needle ? 0 : normalized.startsWith(needle) ? 1 : normalized.includes(needle) ? 2 : -1;
    return quality < 0 ? [] : [{ item, name, quality }];
  }).sort((a, b) => a.quality - b.quality || a.name.length - b.name.length || a.name.localeCompare(b.name, "tr"))
    .map(({ item }) => item);
}

export function declaredSqlVariables(sql: string) {
  const code = sql.replace(/--[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$)|'(?:''|[^'])*(?:'|$)|"(?:""|[^"])*(?:"|$)/g,
    (match) => match.replace(/[^\r\n]/g, " "));
  const batch = code.split(/^[ \t]*GO(?:[ \t]+\d+)?[ \t]*$/im).at(-1) ?? "";
  const variable = String.raw`@[\p{L}_][\p{L}\p{M}\p{N}_$#]*`;
  const names = new Map<string, string>();
  const add = (name: string) => names.set(name.toUpperCase(), name);
  const header = batch.match(new RegExp(String.raw`^\s*(?:CREATE(?:\s+OR\s+ALTER)?|ALTER)\s+(FUNCTION|PROC(?:EDURE)?)\s+` + identifier, "iu"));
  if (header) {
    const tail = batch.slice(header[0].length);
    const boundary = /^FUNCTION$/i.test(header[1]) ? /\bRETURNS\b/i : /\bAS\b(?!\s+(?:\[|[a-z]+\s*[,=]))/i;
    const parameters = tail.split(boundary, 1)[0];
    for (const item of parameters.matchAll(new RegExp(String.raw`(?:^|[(,])\s*(` + variable + String.raw`)\s+(?:AS\s+)?(?=\[|[\p{L}_])`, "giu"))) add(item[1]);
    const returned = tail.match(new RegExp(String.raw`\bRETURNS\s+(` + variable + String.raw`)\s+TABLE\b`, "iu"));
    if (returned) add(returned[1]);
  }
  for (const declaration of batch.matchAll(/\bDECLARE\s+([^;]*?)(?=;|$|\b(?:DECLARE|SELECT|SET|BEGIN|IF|RETURN|INSERT|UPDATE|DELETE|EXEC)\b)/giu)) {
    const tokens = /\[(?:\]\]|[^\]])*\]|[(),]|@[\p{L}_][\p{L}\p{M}\p{N}_$#]*|[^\s(),]+/gu;
    let depth = 0;
    let expecting = true;
    for (const item of declaration[1].matchAll(tokens)) {
      const token = item[0];
      if (token === "(") depth++;
      else if (token === ")") depth--;
      else if (token === "," && depth === 0) expecting = true;
      else if (expecting) {
        if (token.startsWith("@")) add(token);
        expecting = false;
      }
    }
  }
  return [...names.values()];
}

export interface SqlTableReference {
  schema?: string;
  name: string;
}

export function sqlStatementAt(sql: string, offset: number) {
  if (/^(?:\s|--[^\r\n]*(?:\r?\n|$)|\/\*[\s\S]*?\*\/)*(?:CREATE(?:\s+OR\s+ALTER)?|ALTER)\s+(?:PROC(?:EDURE)?|FUNCTION|VIEW|TRIGGER)\b/i.test(sql)) {
    return { start: sql.length - sql.trimStart().length, end: sql.trimEnd().length, sql: sql.trim() };
  }
  const boundaries = [0];
  let depth = 0;
  const tokens = /--[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$)|'(?:''|[^'])*(?:'|$)|\[(?:\]\]|[^\]])*\]|"(?:""|[^"])*"|^[ \t]*GO(?:[ \t]+\d+)?[ \t]*(?=\r?$)|\(|\)|;|\r?\n[ \t]*\r?\n(?:[ \t\r\n]|--[^\r\n]*(?=\r?$)|\/\*(?:[^*]|\*(?!\/))*\*\/)*(?=(?:SELECT|UPDATE|INSERT|DELETE|EXEC(?:UTE)?|MERGE|WITH)\b)/gim;
  for (const match of sql.matchAll(tokens)) {
    const token = match[0];
    if (token === "(") depth++;
    else if (token === ")") depth = Math.max(0, depth - 1);
    else if (depth === 0 && token === ";") boundaries.push(match.index + 1);
    else if (depth === 0 && /^\s*GO\b/i.test(token)) boundaries.push(match.index, match.index + token.length);
    else if (depth === 0 && /^\r?\n/.test(token) && !/\b(?:UNION(?:\s+ALL)?|INTERSECT|EXCEPT|AS)\s*$/i.test(sql.slice(0, match.index))) {
      boundaries.push(match.index, match.index + token.length);
    }
  }
  let start = boundaries.filter((boundary) => boundary <= offset).at(-1) ?? 0;
  let end = boundaries.find((boundary) => boundary > offset) ?? sql.length;
  const trivia = /^(?:\s|--[^\r\n]*|\/\*[\s\S]*?\*\/)*$/;
  if (end < sql.length && trivia.test(sql.slice(start, end))) {
    start = end;
    end = boundaries.find((boundary) => boundary > start) ?? sql.length;
  }
  const statement = sql.slice(start, end);
  return { start: start + statement.length - statement.trimStart().length, end: start + statement.trimEnd().length, sql: statement.trim() };
}

export function asAlterDefinition(definition: string) {
  return definition.replace(/^(\s*(?:(?:--[^\r\n]*(?:\r?\n|$)|\/\*[\s\S]*?\*\/)\s*)*)CREATE(?:\s+OR\s+ALTER)?(?=\s+(?:PROC(?:EDURE)?|FUNCTION|VIEW|TRIGGER)\b)/i, "$1ALTER");
}

export function canAppendNoLock(sqlBefore: string, sqlAfter: string) {
  return new RegExp(String.raw`\b(?:FROM|JOIN)\s+${identifier}\s*$`, "iu").test(sqlBefore)
    && !/^\s*(?:WITH\s*\(|\()/i.test(sqlAfter);
}

export function automaticTableAlias(lineBeforeCursor: string): string | null {
  lineBeforeCursor = sqlStatementAt(lineBeforeCursor, lineBeforeCursor.length).sql + (/\s$/.test(lineBeforeCursor) ? " " : "");
  const match = lineBeforeCursor.match(new RegExp(String.raw`\b(?:FROM|JOIN|UPDATE|INTO)\s+(${identifier})\s+$`, "iu"));
  if (!match) return null;
  const tableName = identifierParts(match[1]).at(-1) ?? "";
  const base = tableName.split(/[_\s]+/).map((word) => word.match(/\p{L}/u)?.[0] ?? "").join("").toLocaleUpperCase("tr");
  if (!base) return null;
  const previousSql = lineBeforeCursor.slice(0, match.index);
  const usedAliases = extractTableReferences(previousSql, false);
  let alias = base;
  for (let suffix = 2; usedAliases.has(alias.toUpperCase()); suffix++) alias = base + suffix;
  return alias;
}

export function extractTableReferences(sql: string, includeImplicit = true) {
  const references = new Map<string, SqlTableReference>();
  const expression = new RegExp(String.raw`\b(?:FROM|JOIN|UPDATE|INTO)\s+(${identifier})(?:(?:(?<=\])\s*|\s+)(?:AS\s+)?(${aliasIdentifier}))?`, "giu");
  for (const match of sql.matchAll(expression)) {
    const parts = identifierParts(match[1]);
    const name = parts.at(-1) ?? "";
    const schema = parts.length > 1 ? parts.at(-2) : undefined;
    const reference = { schema, name };
    const candidate = match[2] ? unquoteIdentifier(match[2]).toLocaleUpperCase("en-US") : "";
    if (candidate && !reservedAliases.has(candidate)) references.set(candidate, reference);
    const implicit = name.toLocaleUpperCase("en-US");
    if (includeImplicit && !references.has(implicit)) references.set(implicit, reference);
  }
  return references;
}

export function extractTableAliases(sql: string) {
  return new Map([...extractTableReferences(sql)].map(([alias, reference]) => [alias, reference.name.toLocaleUpperCase("en-US")]));
}

export function resolveAliasObject(sql: string, alias: string, objects: SqlObjectMetadata[]) {
  const reference = extractTableReferences(sql).get(unquoteIdentifier(alias).toLocaleUpperCase("en-US"));
  if (!reference) return undefined;
  const candidates = objects.filter((object) =>
    (object.kind === "table" || object.kind === "view")
    && object.name.localeCompare(reference.name, undefined, { sensitivity: "accent" }) === 0);
  if (reference.schema) {
    return candidates.find((object) => object.schema.localeCompare(reference.schema!, undefined, { sensitivity: "accent" }) === 0);
  }
  return candidates.find((object) => object.schema.toLocaleUpperCase("en-US") === "DBO") ?? candidates[0];
}

export function definitionTargetAtOffset(sql: string, offset: number): string | null {
  const boundedOffset = Math.max(0, Math.min(offset, sql.length));
  const lineStart = sql.lastIndexOf("\n", boundedOffset - 1) + 1;
  const lineEndIndex = sql.indexOf("\n", boundedOffset);
  const lineEnd = lineEndIndex === -1 ? sql.length : lineEndIndex;
  const line = sql.slice(lineStart, lineEnd);
  const column = boundedOffset - lineStart;
  const beforeCursor = line.slice(0, column);
  const execMatch = beforeCursor.match(new RegExp(String.raw`\bEXEC(?:UTE)?\s+(${identifier})\s*(?:[^\n]*)$`, "iu"));
  if (execMatch) return identifierParts(execMatch[1]).map(formatSqlIdentifier).join(".");

  const candidate = [...line.matchAll(new RegExp(identifier, "gu"))]
    .find((match) => match.index <= column && column <= match.index + match[0].length);
  return candidate ? identifierParts(candidate[0]).map(formatSqlIdentifier).join(".") : null;
}

export function sqlFunctionCalls(sql: string) {
  const tokens = new RegExp(String.raw`--[^\r\n]*|/\*[\s\S]*?(?:\*/|$)|N?'(?:''|[^'])*(?:'|$)|` + identifier + String.raw`|[^\s]`, "giu");
  const calls: { name: string; arguments: number[]; start: number; end: number; separators: number[] }[] = [];
  const stack: (typeof calls[number] & { awaitingArgument: boolean })[] = [];
  let previous = "";
  let previousOffset = 0;
  for (const match of sql.matchAll(tokens)) {
    const token = match[0];
    if (token.startsWith("--") || token.startsWith("/*")) continue;
    const frame = stack.at(-1);
    if (frame?.awaitingArgument && token !== ")" && token !== ",") {
      frame.arguments.push(match.index);
      frame.awaitingArgument = false;
    }
    if (token === "(") {
      const name = new RegExp("^" + identifier + "$", "u").test(previous)
        ? identifierParts(previous).map((part) => "[" + part.replaceAll("]", "]]") + "]").join(".")
        : "";
      const declaration = /\b(?:CREATE(?:\s+OR\s+ALTER)?|ALTER)\s+FUNCTION\s*$/i.test(sql.slice(0, previousOffset));
      stack.push({ name: declaration ? "" : name, arguments: [], separators: [], start: match.index + 1, end: sql.length, awaitingArgument: true });
    } else if (token === ")") {
      const call = stack.pop();
      if (call?.name) calls.push({ ...call, end: match.index });
    } else if (token === "," && frame) {
      frame.separators.push(match.index);
      frame.awaitingArgument = true;
    }
    previous = token;
    previousOffset = match.index;
  }
  return [...calls, ...stack.filter((call) => call.name)];
}

export function sqlRoutineCalls(sql: string) {
  const calls: (ReturnType<typeof sqlFunctionCalls>[number] & { procedure?: boolean })[] = sqlFunctionCalls(sql);
  const tokens = [...sql.matchAll(new RegExp(String.raw`--[^\r\n]*|/\*[\s\S]*?(?:\*/|$)|N?'(?:''|[^'])*(?:'|$)|@[\p{L}_][\p{L}\p{N}_$#]*|` + identifier + String.raw`|[^\s]`, "giu"))]
    .filter(([token]) => !token.startsWith("--") && !token.startsWith("/*"));
  for (const [index, token] of tokens.entries()) {
    if (!/^EXEC(?:UTE)?$/i.test(token[0])) continue;
    let next = index + 1;
    if (tokens[next]?.[0].startsWith("@") && tokens[next + 1]?.[0] === "=") next += 2;
    const routine = tokens[next];
    if (!routine || /^AS$/i.test(routine[0]) || !new RegExp("^" + identifier + "$", "u").test(routine[0])) continue;
    const name = identifierParts(routine[0]).map((part) => "[" + part.replaceAll("]", "]]") + "]").join(".");
    const start = routine.index + routine[0].length;
    const args: number[] = [];
    const separators: number[] = [];
    let awaiting = true;
    let depth = 0;
    let end = sql.length;
    for (const part of tokens.slice(next + 1)) {
      const value = part[0];
      if (depth === 0 && /^(?:;|\)|GO|SELECT|EXEC(?:UTE)?|SET|INSERT|UPDATE|DELETE|DECLARE|BEGIN|END|RETURN|ALTER|CREATE)$/i.test(value)) {
        end = part.index;
        break;
      }
      if (depth === 0 && value === ",") {
        separators.push(part.index);
        awaiting = true;
        continue;
      }
      if (awaiting) {
        args.push(part.index);
        awaiting = false;
      }
      if (value === "(") depth++;
      if (value === ")") depth--;
    }
    calls.push({ name, arguments: args, start, end, separators, procedure: true });
  }
  return calls;
}

export function registerSqlParameterHints(
  monaco: Monaco,
  resolveParameters: (identifier: string) => Promise<string[]>,
) {
  monaco.languages.registerSignatureHelpProvider("sql", {
    signatureHelpTriggerCharacters: ["(", ",", " "],
    signatureHelpRetriggerCharacters: [","],
    async provideSignatureHelp(model, position, token) {
      const offset = model.getOffsetAt(position);
      const call = sqlRoutineCalls(model.getValue()).filter((item) => item.start <= offset && offset <= item.end)
        .sort((a, b) => b.start - a.start)[0];
      if (!call) return null;
      const parameters = await resolveParameters(call.name);
      if (!parameters.length || token.isCancellationRequested) return null;
      const activeParameter = Math.min(parameters.length - 1, call.separators.filter((point) => point < offset).length);
      return {
        value: { activeSignature: 0, activeParameter, signatures: [{
          label: identifierParts(call.name).join(".") + (call.procedure ? " " + parameters.join(", ") : "(" + parameters.join(", ") + ")"),
          parameters: parameters.map((label) => ({ label })),
        }] },
        dispose() {},
      };
    },
  });
  return (editor: ReturnType<Monaco["editor"]["create"]>, onContextChange: (update: () => void) => { dispose(): void }) => {
    const decorations = editor.createDecorationsCollection();
    let timer: ReturnType<typeof setTimeout>;
    let revision = 0;
    function schedule() {
      const current = ++revision;
      clearTimeout(timer);
      timer = setTimeout(() => void render(current), 160);
    }
    async function render(current: number) {
      const model = editor.getModel();
      if (!model) return;
      const ranges = editor.getVisibleRanges();
      const sql = model.getValue();
      const calls = sqlRoutineCalls(sql).filter((call) =>
        call.arguments.some((offset) => ranges.some((range) => range.containsPosition(model.getPositionAt(offset)))));
      const names = new Map([...new Set(calls.map((call) => call.name))].map((name) => [name, resolveParameters(name)]));
      const hints = (await Promise.all(calls.map(async (call) => {
        const parameters = await names.get(call.name);
        return call.arguments.flatMap((offset) => {
          if (/^@[\p{L}_][\p{L}\p{N}_$#]*\s*=/u.test(sql.slice(offset))) return [];
          const index = call.separators.filter((point) => point < offset).length;
          const label = parameters?.[index];
          if (!label) return [];
          const position = model.getPositionAt(offset);
          return [{
            range: monaco.Range.fromPositions(position),
            options: { description: "sql-parameter-hint", showIfCollapsed: true, before: { content: label + ": ", inlineClassName: "sql-parameter-hint", cursorStops: monaco.editor.InjectedTextCursorStops.None } },
          }];
        });
      }))).flat();
      if (current === revision && editor.getModel() === model) decorations.set(hints);
    }
    const listeners = [
      editor.onDidChangeModel(() => { decorations.clear(); schedule(); }),
      editor.onDidChangeModelContent(schedule),
      editor.onDidScrollChange((event) => { if (event.scrollTopChanged) schedule(); }),
      onContextChange(() => { decorations.clear(); schedule(); }),
    ];
    editor.onDidDispose(() => {
      revision++;
      clearTimeout(timer);
      listeners.forEach((listener) => listener.dispose());
    });
    schedule();
  };
}

async function resolveBaseColumns(sql: string, alias: string, objects: SqlObjectMetadata[]) {
  const reference = extractTableReferences(sql).get(unquoteIdentifier(alias).toUpperCase());
  const known = resolveAliasObject(sql, alias, objects);
  const object = known ?? (reference ? { schema: reference.schema ?? "", name: reference.name, kind: "table" as const } : undefined);
  const columns = object ? (object.columns?.length ? object.columns : await columnResolver(object)) : [];
  return { object, columns };
}

function scopedCompletionAliases(sql: string, offset: number, objects: SqlObjectMetadata[]) {
  return sqlScopedAliases(sql, offset, async (statement, alias) => (await resolveBaseColumns(statement, alias, objects)).columns);
}

export async function resolveCompletionColumns(sql: string, alias: string, objects = metadataResolver(), offset?: number) {
  const scope = await scopedCompletionAliases(sql, offset ?? sql.trimEnd().length, objects);
  const binding = scope?.get(unquoteIdentifier(alias).toUpperCase());
  if (scope && !binding) return { object: undefined, columns: [] };
  if (binding?.columns) return { object: undefined, columns: binding.columns };
  if (binding?.source) sql = "SELECT * FROM " + binding.source + " AS " + binding.alias;
  else if (binding) return { object: undefined, columns: [] };
  return resolveBaseColumns(sql, alias, objects);
}

export function groupByInsertion(sql: string, start: number, end: number, field: string) {
  if (!/^\s*SELECT\b/i.test(sql)) return undefined;
  const tokens = /--[^\r\n]*|\/\*[\s\S]*?\*\/|'(?:''|[^'])*'|\[(?:\]\]|[^\]])*\]|"(?:""|[^"])*"|[(),;]|\b(?:SELECT|FROM|GROUP\s+BY|HAVING|ORDER\s+BY|OFFSET|OPTION|FOR|UNION|INTERSECT|EXCEPT)\b/gi;
  const topLevel = [];
  let depth = 0;
  for (const token of sql.matchAll(tokens)) {
    if (token[0] === "(") depth++;
    else if (token[0] === ")") depth--;
    else if (!depth) topLevel.push(token);
  }
  const from = topLevel.find((token) => /^FROM$/i.test(token[0]));
  const group = topLevel.find((token) => /^GROUP/i.test(token[0]));
  if (!from || !group || end > from.index || topLevel.some((token) => /^(UNION|EXCEPT|INTERSECT)/i.test(token[0]))) return undefined;
  const startOfField = topLevel.filter((token) => token.index < start && /^(SELECT|,)$/i.test(token[0])).at(-1);
  const endOfField = topLevel.find((token) => token.index >= end && /^(FROM|,)$/i.test(token[0]));
  if (!startOfField || !endOfField || !/^\s*(?:DISTINCT\s+)?$/i.test(sql.slice(startOfField.index + startOfField[0].length, start))
    || !/^\s*(?:AS\s+\w+\s*)?$/i.test(sql.slice(end, endOfField.index))) return undefined;

  const groupStart = group.index + group[0].length;
  const boundary = topLevel.find((token) => token.index >= groupStart && /^(HAVING|ORDER|OFFSET|OPTION|FOR|;)/i.test(token[0]));
  const groupKeys = sql.slice(groupStart, boundary?.index).trimEnd();
  const plainKeys = new RegExp("^\\s*" + identifier + "(?:\\s*,\\s*" + identifier + ")*$", "iu");
  if (!plainKeys.test(groupKeys)) return undefined;
  const normalize = (value: string) => identifierParts(value.trim()).join(".").toUpperCase();
  const fieldParts = identifierParts(field);
  const groupIdentifiers = groupKeys.match(new RegExp(identifier, "giu")) ?? [];
  const alreadyGrouped = groupIdentifiers.some((key) =>
    normalize(key) === normalize(field) || (identifierParts(key).length === 1 && normalize(key) === fieldParts.at(-1)?.toUpperCase()));
  return alreadyGrouped ? undefined : groupStart + groupKeys.length;
}

export function matchingJoinColumns(left: string[], right: string[]) {
  const rightNames = new Map(right.map((column) => [column.toUpperCase(), column]));
  return left.flatMap((column) => {
    const match = rightNames.get(column.toUpperCase());
    return match === undefined ? [] : [{ left: column, right: match }];
  });
}

export function tableAliasSuffix(alias: string, autoNolock: boolean) {
  return formatSqlIdentifier(alias) + (autoNolock ? " WITH (NOLOCK) " : " ");
}

export function registerSqlCompletionProvider(monaco: Monaco, autoNolock: () => boolean) {
  return monaco.languages.registerCompletionItemProvider("sql", {
    triggerCharacters: [".", " ", "@"],
    async provideCompletionItems(model, position) {
      const textBeforeCursor = model.getValueInRange({
        startLineNumber: 1,
        startColumn: 1,
        endLineNumber: position.lineNumber,
        endColumn: position.column,
      });
      const word = model.getWordUntilPosition(position);
      const range = {
        startLineNumber: position.lineNumber,
        endLineNumber: position.lineNumber,
        startColumn: word.startColumn,
        endColumn: word.endColumn,
      };
      const variablePrefix = textBeforeCursor.match(/(?:^|[^@\p{L}\p{N}_])(@[\p{L}\p{M}\p{N}_$#]*)$/u)?.[1];
      const typePrefix = textBeforeCursor.match(/\bDECLARE[ \t]+@[\p{L}\p{M}\p{N}_$#]+[ \t]+([\p{L}\p{M}\p{N}_]*)$/iu)?.[1];
      if (typePrefix !== undefined || (variablePrefix && !/\bDECLARE[ \t]+@[\p{L}\p{M}\p{N}_$#]*$/iu.test(textBeforeCursor))) {
        const prefix = typePrefix ?? variablePrefix ?? "";
        const isVariable = typePrefix === undefined;
        const names = isVariable
          ? declaredSqlVariables(textBeforeCursor.slice(0, -prefix.length))
          : sqlServerTypes;
        return { suggestions: rankSqlCompletions(names, prefix, (name) => name).map((name, index) => ({
          label: name,
          insertText: name,
          filterText: prefix || name,
          sortText: String(index).padStart(8, "0"),
          kind: isVariable ? monaco.languages.CompletionItemKind.Variable : monaco.languages.CompletionItemKind.TypeParameter,
          range: { ...range, startColumn: position.column - prefix.length },
        })) };
      }
      const objects = metadataResolver();
      const declaration = textBeforeCursor.match(new RegExp(
        "\\b(?:FROM|JOIN|UPDATE|INTO)\\s+" + identifier + "\\s+(?:AS\\s+)?(" + aliasIdentifier + ")[ \\t]*$", "iu",
      ));
      if (declaration && !reservedAliases.has(unquoteIdentifier(declaration[1]).toUpperCase())) {
        return { suggestions: [] };
      }
      const objectContext = textBeforeCursor.match(/\b(EXEC(?:UTE)?|FROM|JOIN|UPDATE|INTO)[ \t]+((?:[\p{L}\p{M}\p{N}_.$#]|\[(?:[^\]\n]|\]\])*\]|\[[^\]\n]*)*)$/iu);
      const aliasAccess = objectContext ? null : textBeforeCursor.match(new RegExp("(" + aliasIdentifier + ")" + String.raw`\s*\.\s*([\p{L}\p{M}\p{N}_$#]*)$`, "u"));
      const offset = model.getOffsetAt(position);
      const statement = sqlStatementAt(model.getValue(), offset);
      const absoluteRange = (start: number, end: number) => {
        const from = model.getPositionAt(start);
        const to = model.getPositionAt(end);
        return new monaco.Range(from.lineNumber, from.column, to.lineNumber, to.column);
      };
      const groupingEdits = (start: number, end: number, field: string) => {
        const insertion = groupByInsertion(statement.sql, start - statement.start, end - statement.start, field);
        if (insertion === undefined) return undefined;
        const target = insertion + statement.start;
        return [{ range: absoluteRange(target, target), text: ", " + field }];
      };
      const joinPrefix = textBeforeCursor.match(/\bON[ \t]+([\w$#]*)$/i);
      const sqlBeforeOn = joinPrefix ? textBeforeCursor.slice(statement.start, -joinPrefix[0].length) : "";
      if (joinPrefix && /\bJOIN\b/i.test(sqlBeforeOn) && !/^\s*[.=]/.test(model.getValue().slice(offset))) {
        const references = [...extractTableReferences(sqlBeforeOn, false).keys()];
        if (references.length >= 2) {
          const right = references[references.length - 1];
          const { columns: rightColumns } = await resolveCompletionColumns(sqlBeforeOn, right, objects);
          const pairs = (await Promise.all(references.slice(0, -1).map(async (left) => {
            const { columns } = await resolveCompletionColumns(sqlBeforeOn, left, objects);
            return matchingJoinColumns(columns, rightColumns).map((match) => ({ left, match }));
          }))).flat();
          const prefix = joinPrefix[1];
          const suggestions = pairs.filter(({ left }) => !prefix || left.startsWith(prefix.toUpperCase()) || right.startsWith(prefix.toUpperCase()))
            .slice(0, 30).map(({ left, match }, index) => {
              const condition = `${formatSqlIdentifier(left)}.${formatSqlIdentifier(match.left)} = ${formatSqlIdentifier(right)}.${formatSqlIdentifier(match.right)}`;
              return {
                label: condition,
                insertText: condition,
                filterText: prefix || condition,
                sortText: String(index).padStart(8, "0"),
                detail: "Matching column names",
                kind: monaco.languages.CompletionItemKind.Field,
                range: absoluteRange(offset - prefix.length, offset),
              };
            });
          if (suggestions.length) return { suggestions };
        }
      }
      if (aliasAccess) {
        const typedAlias = unquoteIdentifier(aliasAccess[1]).toUpperCase();
        const references = await scopedCompletionAliases(model.getValue(), offset, objects) ?? extractTableReferences(statement.sql);
        const candidates = [...references.keys()].filter((alias) => alias.startsWith(typedAlias));
        const alias = !references.has(typedAlias) && candidates.length === 1 ? candidates[0] : aliasAccess[1];
        const { object, columns } = await resolveCompletionColumns(model.getValue(), alias, objects, offset);
        const corrected = alias !== aliasAccess[1];
        const fieldStart = offset - aliasAccess[0].length;
        return {
          suggestions: rankSqlCompletions(columns, aliasAccess[2], (column) => column).map((column, index) => {
            const quoted = formatSqlIdentifier(column);
            const qualified = formatSqlIdentifier(unquoteIdentifier(alias)) + "." + quoted;
            return {
              label: column,
              filterText: corrected ? aliasAccess[0] : aliasAccess[2] || column,
              sortText: String(index).padStart(8, "0"),
              kind: monaco.languages.CompletionItemKind.Field,
              insertText: corrected ? qualified : quoted,
              detail: object ? `${object.schema}.${object.name} column` : "Column",
              range: corrected ? absoluteRange(fieldStart, offset) : range,
              additionalTextEdits: groupingEdits(fieldStart, offset, qualified),
            };
          }),
        };
      }

      const expectsExecutable = /^EXEC/i.test(objectContext?.[1] ?? "");
      const expectsObject = Boolean(objectContext) && !expectsExecutable;
      const objectRange = objectContext
        ? { ...range, startColumn: position.column - objectContext[2].length, endColumn: position.column }
        : range;
      const candidateObjects = objects.filter((object) => expectsExecutable
        ? object.kind === "procedure"
        : object.kind === "table" || object.kind === "view" || object.kind === "function");
      const typedObject = objectContext?.[2] ?? "";
      const qualifier = typedObject.match(new RegExp("^(" + aliasIdentifier + ")\\.", "u"));
      const objectQuery = typedObject.slice(qualifier?.[0].length ?? 0);
      const scopedObjects = qualifier
        ? candidateObjects.filter((object) => object.schema.localeCompare(unquoteIdentifier(qualifier[1]), undefined, { sensitivity: "accent" }) === 0)
        : candidateObjects;
      const objectSuggestions = rankSqlCompletions(scopedObjects, objectQuery, (object) => object.name).map((object, index) => {
        const qualified = [object.schema, object.name].map(formatSqlIdentifier).join(".");
        const alias = /^(FROM|JOIN)$/i.test(objectContext?.[1] ?? "") && object.kind !== "function"
          ? automaticTableAlias(textBeforeCursor.slice(0, textBeforeCursor.length - typedObject.length) + qualified + " ")
          : null;
        return {
        label: `${object.schema}.${object.name}`,
        filterText: typedObject || undefined,
        sortText: objectContext ? String(index).padStart(8, "0") : undefined,
        kind: object.kind === "procedure" || object.kind === "function" ? monaco.languages.CompletionItemKind.Function : monaco.languages.CompletionItemKind.Struct,
        insertText: alias ? qualified + " " + tableAliasSuffix(alias, autoNolock() && canAppendNoLock(textBeforeCursor.slice(0, textBeforeCursor.length - typedObject.length) + qualified, model.getValue().slice(model.getOffsetAt(position))) && (object.kind === "table" || object.kind === "view")) : qualified,
        detail: object.kind,
        range: objectRange,
        };
      });
      if (expectsObject || expectsExecutable) return { suggestions: objectSuggestions };

      const sql = sqlStatementAt(model.getValue(), model.getOffsetAt(position)).sql;
      const aliases = word.word ? (await scopedCompletionAliases(model.getValue(), offset, objects) ?? extractTableReferences(sql, false)) : new Map();
      const candidates = word.word ? (await Promise.all(
        [...aliases.keys()].map(async (alias: string) => {
          const { columns } = await resolveCompletionColumns(model.getValue(), alias, objects, offset);
          return columns.map((column) => ({ alias, column }));
        }),
      )).flat() : [];
      const fields = rankSqlCompletions(candidates, word.word, (field) => field.column).map(({ alias, column }, index) => {
        const qualified = formatSqlIdentifier(alias) + "." + formatSqlIdentifier(column);
        return {
          label: qualified,
          insertText: qualified,
          additionalTextEdits: groupingEdits(offset - word.word.length, offset, qualified),
          filterText: word.word,
          sortText: "0" + String(index).padStart(8, "0"),
          kind: monaco.languages.CompletionItemKind.Field,
          range,
        };
      });
      const keywordSuggestions = sqlKeywords.map((keyword) => ({
        label: keyword,
        kind: monaco.languages.CompletionItemKind.Keyword,
        insertText: keyword,
        range,
      }));
      return {
        suggestions: [
          ...fields,
          ...keywordSuggestions,
          {
            label: "SELECT TOP 100",
            kind: monaco.languages.CompletionItemKind.Snippet,
            insertText: "SELECT TOP 100\n    ${1:*}\nFROM ${2:TABLE_NAME}",
            insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
            detail: "Query template",
            range,
          },
        ],
      };
    },
  });
}
