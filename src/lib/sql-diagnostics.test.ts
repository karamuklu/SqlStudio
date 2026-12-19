import { expect, it } from "vitest";
import { sqlDiagnostics, sqlNameDiagnostics } from "./sql-diagnostics";

it("ignores delimiters in escaped strings, bracketed identifiers and nested comments", () => {
  expect(sqlDiagnostics("SELECT 'a''(', [a]](b] /* /* ) */ ) */ -- (")).toEqual([]);
});

it("marks the exact offsets of unmatched delimiters", () => {
  expect(sqlDiagnostics("SELECT ) + (1").map((issue) => issue.offset)).toEqual([7, 11]);
  expect(sqlDiagnostics("SELECT 'broken")[0]?.offset).toBe(7);
});

it("underlines a mistyped qualifier and missing column in a SELECT", async () => {
  const sql = "select od.OrderID, o.BadColumn, o.OrderID from Orders o";
  const issues = await sqlNameDiagnostics(sql, async () => ["OrderID"]);
  expect(issues.map((issue) => sql.slice(issue.offset, issue.offset + issue.length))).toEqual(["od.OrderID", "o.BadColumn"]);
});

it("handles independent queries, joins, quoted identifiers and comments", async () => {
  const sql = "select o.OrderID from Orders o;\nselect od.[Order ID], c.ID from dbo.[Order Details] od join Customers c on c.ID = od.[Order ID] -- wrong.A";
  expect(await sqlNameDiagnostics(sql, async (_, alias) => alias === "od" ? ["Order ID"] : alias === "o" ? ["OrderID"] : ["ID"])).toEqual([]);
});

it("does not flag unresolved metadata or complex scopes", async () => {
  expect(await sqlNameDiagnostics("select o.Unknown from Orders o", async () => [])).toEqual([]);
  expect(await sqlNameDiagnostics("select x.ID from (select ID from T) x", async () => [])).toEqual([]);
  expect(await sqlNameDiagnostics("select a.ID, b.ID from A a, B b", async () => [])).toEqual([]);
  expect(await sqlNameDiagnostics("select o.ID from OtherDb.dbo.Orders o", async () => ["Other"])).toEqual([]);
});
