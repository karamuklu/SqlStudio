import { expect, it } from "vitest";
import { sqlDiagnostics, sqlNameDiagnostics, sqlScopedAliases } from "./sql-diagnostics";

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

it("returns projected columns for the UAK derived table while typing in the outer SELECT", async () => {
  const sql = `SELECT t.FISNO SIPARISNO, t.STOK_KODU, T4.STOK_ADI, t.STHAR_GCMIK SIPMIKTAR,
    t2.ISEMRINO, t2.MIKTAR ISEMRIMIKTAR, uak.URETMIKTAR,
    ROUND(URETTOPLAMSURE, 2) URETIMSAAT, T.FIRMA_DOVTUT SIPTESLIMMIK,
    nws.DURUM SEVKIYATDURUMU, uak.
    --,uak.*
    FROM dbo.TBLSIPATRA T
    JOIN dbo.TBLISEMRI T2 ON t.FISNO=t2.SIPARIS_NO AND t.SIRA=t2.SIPKONT AND t.STOK_KODU=t2.STOK_KODU
    JOIN (
      SELECT SUM(DATEDIFF(SECOND, BASLANGICTARIH, BITISTARIHSAAT) / 3600.0) URETTOPLAMSURE,
        SUM(t3.URETILENMIKTAR)URETMIKTAR, T3.ISEMRINO, T3.STOKKODU
      FROM dbo.TBLUAKMAS T3 GROUP BY T3.ISEMRINO,T3.STOKKODU
    )UAK ON t2.ISEMRINO=uak.isemrino
    JOIN dbo.TBLSTSABIT T4 ON T.STOK_KODU=T4.STOK_KODU
    JOIN dbo.NTS_WM_SEVKPLAN NWS ON t.INCKEYNO=nws.SIPINCKEY
    WHERE T.FISNO LIKE '%D0000000006200'`;
  const scope = await sqlScopedAliases(sql, sql.indexOf("uak.\n") + 4);
  expect(scope?.get("UAK")?.columns).toEqual(["URETTOPLAMSURE", "URETMIKTAR", "ISEMRINO", "STOKKODU"]);
});
it("validates aliases per UNION arm and exposes first-arm output names", async () => {
  const sql = "SELECT u.ID, u.Bad FROM (SELECT a.ID FROM A a UNION ALL SELECT b.OtherID FROM B b WHERE a.ID=1) u";
  const issues = await sqlNameDiagnostics(sql, async () => []);
  expect(issues.map(issue => sql.slice(issue.offset, issue.offset + issue.length))).toEqual(["u.Bad", "a.ID"]);
  expect((await sqlScopedAliases(sql, sql.indexOf("u.ID")))?.get("U")?.columns).toEqual(["ID"]);
});
it("checks CTE declarations, explicit output columns, and references from later CTEs", async () => {
  const sql = "WITH c (ID) AS (SELECT a.ID FROM A a WHERE z.ID=1), d AS (SELECT c.ID FROM c) SELECT d.ID, d.Bad FROM d";
  const issues = await sqlNameDiagnostics(sql, async () => ["ID"]);
  expect(issues.map(issue => sql.slice(issue.offset, issue.offset + issue.length))).toEqual(["z.ID", "d.Bad"]);
});
it("does not leak aliases between UNION arms", async () => {
  const sql = "SELECT a.ID FROM A a UNION ALL\n\nSELECT b.ID, a.ID FROM B b";
  expect((await sqlNameDiagnostics(sql, async () => ["ID"])).map(issue => sql.slice(issue.offset, issue.offset + issue.length))).toEqual(["a.ID"]);
});

it("resolves correlated aliases and marks invalid columns inside repeated INSERT SELECT blocks", async () => {
  const sql = `IF @enabled = 'E'
BEGIN
  INSERT INTO TBLDEPHAR (STOKKODU)
  SELECT A.STOKKODU FROM TBLDEPHAR A WITH (NOLOCK)
  WHERE A.STOKKODU IN (SELECT N.STOK_KODU FROM NTS_WM_SAYIM N WHERE N.STOK_KODU = A.STOK_KODU)
  INSERT INTO TBLDEPHAR (STOKKODU)
  SELECT Z.STOKKODU FROM TBLDEPHAR Z
END`;
  const offset = sql.indexOf("A.STOK_KODU") + 4;
  const scope = await sqlScopedAliases(sql, offset);
  expect(scope?.get("A")?.source).toBe("TBLDEPHAR");
  expect(scope?.get("N")?.source).toBe("NTS_WM_SAYIM");
  expect(scope?.has("Z")).toBe(false);
  const issues = await sqlNameDiagnostics(sql, async (_, alias) => alias === "N" ? ["STOK_KODU"] : ["STOKKODU"]);
  expect(issues.map((issue) => sql.slice(issue.offset, issue.offset + issue.length))).toEqual(["A.STOK_KODU"]);
});

it("keeps outer aliases available while typing an unfinished correlated subquery", async () => {
  const sql = "INSERT INTO T(ID) SELECT a.ID FROM T a WHERE EXISTS (SELECT 1 FROM S s WHERE s.ID = a.";
  expect((await sqlScopedAliases(sql, sql.length))?.get("A")?.source).toBe("T");
});
