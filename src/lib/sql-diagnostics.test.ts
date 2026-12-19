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

it("does not flag unresolved metadata or unsupported column sources", async () => {
  expect(await sqlNameDiagnostics("select o.Unknown from Orders o", async () => [])).toEqual([]);
  expect(await sqlNameDiagnostics("select x.ID from (select ID from T) x", async () => [])).toEqual([]);
  expect(await sqlNameDiagnostics("select a.ID, b.ID from A a, B b", async () => [])).toEqual([]);
  expect(await sqlNameDiagnostics("select o.ID from OtherDb.dbo.Orders o", async () => ["Other"])).toEqual([]);
});

it("validates correlated subqueries using parent and local aliases", async () => {
  const sql = "SELECT o.OrderID FROM Orders o WHERE EXISTS (SELECT 1 FROM Details d WHERE d.OrderID=o.OrderID AND dd.OrderID=1 AND d.Bad=1)";
  const issues = await sqlNameDiagnostics(sql, async (statement) => statement.includes("Orders") ? ["OrderID"] : ["OrderID", "ProductID"]);
  expect(issues.map((issue) => sql.slice(issue.offset, issue.offset + issue.length))).toEqual(["dd.OrderID", "d.Bad"]);
});

it("handles alias shadowing and keeps child aliases out of the parent and siblings", async () => {
  const sql = "SELECT a.ID, b.ID FROM Parent a WHERE EXISTS (SELECT a.ChildID FROM Child a WHERE a.ID=1) AND EXISTS (SELECT b.ID FROM Sibling s)";
  const issues = await sqlNameDiagnostics(sql, async (statement) => statement.includes("Child") ? ["ChildID"] : ["ID"]);
  expect(issues.map((issue) => sql.slice(issue.offset, issue.offset + issue.length))).toEqual(["b.ID", "a.ID", "b.ID"]);
});

it("validates derived table aliases without guessing the projected columns", async () => {
  const sql = "SELECT x.ID, z.ID FROM (SELECT t.ID, q.ID FROM T t) x JOIN U u ON u.ID=x.ID";
  const issues = await sqlNameDiagnostics(sql, async () => ["ID"]);
  expect(issues.map((issue) => sql.slice(issue.offset, issue.offset + issue.length))).toEqual(["z.ID", "q.ID"]);
});

it("does not expose sibling FROM aliases to a derived subquery", async () => {
  const sql = "SELECT a.ID FROM A a JOIN (SELECT a.ID FROM B b) x ON x.ID=a.ID";
  const issues = await sqlNameDiagnostics(sql, async () => ["ID"]);
  expect(issues.map((issue) => sql.slice(issue.offset, issue.offset + issue.length))).toEqual(["a.ID"]);
});

it("handles scalar SELECT inside a function and multiple nesting levels", async () => {
  const sql = "SELECT COALESCE((SELECT (SELECT c.ID FROM C c WHERE c.ID=b.ID AND z.ID=1) FROM B b WHERE b.ID=a.ID), 0) FROM A a";
  const issues = await sqlNameDiagnostics(sql, async () => ["ID"]);
  expect(issues.map((issue) => sql.slice(issue.offset, issue.offset + issue.length))).toEqual(["z.ID"]);
});
