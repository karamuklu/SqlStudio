export function toSqlInList(selection: string, mode: "text" | "value"): string {
  const input = selection.trim();
  if (!input) throw new Error("Önce listeye dönüştürülecek satırları seçin.");
  const token = mode === "text" ? /N?'(?:''|[^'])*'/iy : /(?:NULL|[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?|0x[0-9a-f]+)/iy;
  if (input.startsWith("(") && input.endsWith(")")) {
    const inner = input.slice(1, -1);
    const parts = mode === "text" ? /^\s*N?'(?:''|[^'])*'(?:\s*,\s*N?'(?:''|[^'])*')*\s*$/i
      : /^\s*(?:NULL|0x[0-9a-f]+|[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)(?:\s*,\s*(?:NULL|0x[0-9a-f]+|[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?))*\s*$/i;
    if (parts.test(inner)) return input;
  }
  const values = input.split(/\r\n|[\r\n]/).map((line) => line.trim()).filter(Boolean).map((line) => {
    token.lastIndex = 0;
    const match = token.exec(line);
    if (match?.[0] === line) return line;
    if (mode === "value") throw new Error("Ham liste yalnızca sayı, onaltılık değer veya NULL kabul eder.");
    return "N'" + line.replaceAll("'", "''") + "'";
  });
  return "(" + values.join(", ") + ")";
}
