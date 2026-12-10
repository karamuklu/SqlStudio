import type { SqlValue } from "../types/connections";

export type ResultExportFormat = "csv" | "json" | "excel";

const csvCell = (value: SqlValue) => '"' + String(value ?? "").replaceAll('"', '""') + '"';
// XML 1.0 cannot store these control characters.
// eslint-disable-next-line no-control-regex
const xmlText = (value: SqlValue) => String(value ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "")
  .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("\r", "&#13;");

function excelCell(value: SqlValue) {
  if (value === null) return "<Cell/>";
  const type = typeof value === "number" && Number.isFinite(value) ? "Number"
    : typeof value === "boolean" ? "Boolean" : "String";
  return `<Cell><Data ss:Type="${type}">${type === "Boolean" ? Number(value) : xmlText(value)}</Data></Cell>`;
}

export function resultExport(format: ResultExportFormat, headers: string[], rows: Iterable<SqlValue[]>) {
  const parts: string[] = [];
  let batch: string[] = [];
  const append = (line: string) => {
    batch.push(line);
    if (batch.length >= 512) {
      parts.push(batch.join(""));
      batch = [];
    }
  };
  if (format === "csv") {
    append("\uFEFF" + headers.map(csvCell).join(",") + "\r\n");
    for (const row of rows) append(row.map(csvCell).join(",") + "\r\n");
  } else if (format === "json") {
    append('{"columns":' + JSON.stringify(headers) + ',"rows":[');
    let separator = "";
    for (const row of rows) {
      append(separator + JSON.stringify(row));
      separator = ",";
    }
    append("]}");
  } else {
    const worksheet = (number: number, start: number) =>
      `<Worksheet ss:Name="Sonuc ${number}"><Table><Row>${headers.slice(start, start + 256).map(excelCell).join("")}</Row>`;
    append('<?xml version="1.0" encoding="UTF-8"?><?mso-application progid="Excel.Sheet"?>'
      + '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">');
    const streams = Array.from({ length: Math.max(1, Math.ceil(headers.length / 256)) }, (_, index) => {
      const start = index * 256;
      return { start, chunks: [worksheet(index + 1, start)], buffer: [] as string[] };
    });
    let sheetNumber = streams.length;
    let rowCount = 0;
    for (const row of rows) {
      if (rowCount === 65_535) {
        for (const stream of streams) {
          stream.chunks.push(stream.buffer.join(""), "</Table></Worksheet>", worksheet(++sheetNumber, stream.start));
          stream.buffer = [];
        }
        rowCount = 0;
      }
      for (const stream of streams) {
        stream.buffer.push("<Row>" + row.slice(stream.start, stream.start + 256).map(excelCell).join("") + "</Row>");
        if (stream.buffer.length >= 512) {
          stream.chunks.push(stream.buffer.join(""));
          stream.buffer = [];
        }
      }
      rowCount++;
    }
    for (const stream of streams) {
      for (const chunk of stream.chunks) append(chunk);
      append(stream.buffer.join("") + "</Table></Worksheet>");
    }
    append("</Workbook>");
  }
  if (batch.length) parts.push(batch.join(""));
  const metadata = {
    csv: { extension: "csv", contentType: "text/csv;charset=utf-8" },
    json: { extension: "json", contentType: "application/json;charset=utf-8" },
    excel: { extension: "xml", contentType: "application/xml;charset=utf-8" },
  };
  return { ...metadata[format], parts };
}
