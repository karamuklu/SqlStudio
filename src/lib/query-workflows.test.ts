import { expect, it } from "vitest";
import { toSqlInList } from "./sql-in-list";
import { resultExport } from "./result-export";

it("escapes Unicode values and keeps already converted IN lists unchanged", () => {
  const list = toSqlInList("İş emri\r\nO'Brien\n\n", "text");
  expect(list).toBe("(N'İş emri', N'O''Brien')");
  expect(toSqlInList(list, "text")).toBe(list);
  expect(toSqlInList("10248\n-1.5\nNULL", "value")).toBe("(10248, -1.5, NULL)");
  expect(() => toSqlInList("1; DELETE FROM T", "value")).toThrow();
});

it("preserves duplicate column names and typed values in JSON", () => {
  const file = resultExport("json", ["ID", "ID"], [[null, 12], [true, "001"]]);
  expect(JSON.parse(file.parts.join(""))).toEqual({ columns: ["ID", "ID"], rows: [[null, 12], [true, "001"]] });
});

it("quotes CSV and exports text as text for Excel", () => {
  expect(resultExport("csv", ["A"], [['x,"y"']]).parts.join("")).toBe('\uFEFF"A"\r\n"x,""y"""\r\n');
  const excel = resultExport("excel", ["<A>"], [["001 & 2"], [true]]).parts.join("");
  expect(excel).toContain('ss:Type="String">&lt;A&gt;');
  expect(excel).toContain('ss:Type="String">001 &amp; 2');
  expect(excel).toContain('ss:Type="Boolean">1');
});
