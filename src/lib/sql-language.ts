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
const aliasIdentifier = String.raw`(?:\[(?:[^\]]|\]\])*\]|[\p{L}_#][\p{L}\p{M}\p{N}_$#]*)`;
const identifier = aliasIdentifier + String.raw`(?:\s*\.\s*` + aliasIdentifier + ")*";
const unquoteIdentifier = (value: string) => value.startsWith("[") ? value.slice(1, -1).replaceAll("]]", "]") : value;
const identifierParts = (value: string) => (value.match(new RegExp(aliasIdentifier, "gu")) ?? []).map(unquoteIdentifier);

export function formatSqlIdentifier(value: string) {
  return /^[A-Za-z_#][A-Za-z0-9_$#]*$/.test(value) && !reservedAliases.has(value.toUpperCase())
    ? value
    : "[" + value.replaceAll("]", "]]") + "]";
}

export interface SqlTableReference {
  schema?: string;
  name: string;
}

export function automaticTableAlias(lineBeforeCursor: string): string | null {
  const match = lineBeforeCursor.match(new RegExp(String.raw`\b(?:FROM|JOIN|UPDATE|INTO)\s+(${identifier})\s+$`, "iu"));
  if (!match) return null;
  const tableName = identifierParts(match[1]).at(-1) ?? "";
  const firstLetter = tableName.match(/[A-Za-zÇĞİÖŞÜçğıöşü]/u)?.[0];
  return firstLetter?.toLocaleUpperCase("tr") ?? null;
}

export function extractTableReferences(sql: string) {
  const references = new Map<string, SqlTableReference>();
  const expression = new RegExp(String.raw`\b(?:FROM|JOIN|UPDATE|INTO)\s+(${identifier})(?:(?:(?<=\])\s*|\s+)(?:AS\s+)?(${aliasIdentifier}))?`, "giu");
  for (const match of sql.matchAll(expression)) {
    const parts = identifierParts(match[1]);
    const name = parts.at(-1) ?? "";
    const schema = parts.length > 1 ? parts.at(-2) : undefined;
    const reference = { schema, name };
    const candidate = match[2] ? unquoteIdentifier(match[2]).toLocaleUpperCase("en-US") : "";
    if (candidate && !reservedAliases.has(candidate)) references.set(candidate, reference);
    references.set(name.toLocaleUpperCase("en-US"), reference);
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

export function registerSqlCompletionProvider(monaco: Monaco) {
  return monaco.languages.registerCompletionItemProvider("sql", {
    triggerCharacters: [".", " "],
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
      const objects = metadataResolver();
      const declaration = textBeforeCursor.match(new RegExp(
        "\\b(?:FROM|JOIN|UPDATE|INTO)\\s+" + identifier + "\\s+(?:AS\\s+)?(" + aliasIdentifier + ")[ \\t]*$", "iu",
      ));
      if (declaration && !reservedAliases.has(unquoteIdentifier(declaration[1]).toUpperCase())) {
        return { suggestions: [] };
      }
      const objectContext = textBeforeCursor.match(/\b(EXEC(?:UTE)?|FROM|JOIN|UPDATE|INTO)[ \t]+((?:[\p{L}\p{M}\p{N}_.$#]|\[(?:[^\]\n]|\]\])*\]|\[[^\]\n]*)*)$/iu);
      const aliasAccess = objectContext ? null : textBeforeCursor.match(new RegExp("(" + aliasIdentifier + ")" + String.raw`\s*\.\s*([\p{L}\p{M}\p{N}_$#]*)$`, "u"));
      if (aliasAccess) {
        const object = resolveAliasObject(model.getValue(), aliasAccess[1], objects);
        const columns = object ? (object.columns?.length ? object.columns : await columnResolver(object)) : [];
        return {
          suggestions: columns.map((column) => ({
            label: column,
            kind: monaco.languages.CompletionItemKind.Field,
            insertText: formatSqlIdentifier(column),
            detail: object ? `${object.schema}.${object.name} column` : "Column",
            range,
          })),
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
      const objectSuggestions = candidateObjects.map((object) => ({
        label: `${object.schema}.${object.name}`,
        filterText: objectContext?.[2].includes("[")
          ? [object.schema, object.name].map(formatSqlIdentifier).join(".")
          : undefined,
        kind: object.kind === "procedure" || object.kind === "function" ? monaco.languages.CompletionItemKind.Function : monaco.languages.CompletionItemKind.Struct,
        insertText: [object.schema, object.name].map(formatSqlIdentifier).join("."),
        detail: object.kind,
        range: objectRange,
      }));
      if (expectsObject || expectsExecutable) return { suggestions: objectSuggestions };

      const keywordSuggestions = sqlKeywords.map((keyword) => ({
        label: keyword,
        kind: monaco.languages.CompletionItemKind.Keyword,
        insertText: keyword,
        range,
      }));
      return {
        suggestions: [
          ...keywordSuggestions,
          ...objectSuggestions,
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
