import type { Monaco } from "@monaco-editor/react";
import { describe, expect, it } from "vitest";
import { asAlterDefinition, sqlStatementAt, automaticTableAlias, declaredSqlVariables, definitionTargetAtOffset, extractTableAliases, extractTableReferences, formatSqlIdentifier, groupByInsertion, matchingJoinColumns, rankSqlCompletions, resolveAliasObject, resolveCompletionColumns, registerSqlCompletionProvider, sqlFunctionCalls, sqlRoutineCalls } from "./sql-language";

it("selects the current statement and leaves semicolons in literals alone", () => {
  const sql = "SELECT ';' AS Value;\n\nSELECT 2";
  const current = sqlStatementAt(sql, sql.length);
  expect(sql.slice(current.start, current.end)).toBe("SELECT 2");
  expect(sqlStatementAt(sql, 9).sql).toBe("SELECT ';' AS Value;");
});

it("converts module headers to ALTER and keeps their bodies together", () => {
  const sql = asAlterDefinition("-- header\nCREATE OR ALTER PROC dbo.p AS\nSELECT 1;\n\nSELECT 2");
  expect(sql).toContain("-- header\nALTER PROC");
  expect(sqlStatementAt(sql, sql.length).sql).toBe(sql);
});

it("finds argument positions without treating commas in strings or nested calls as separators", () => {
  const sql = "SELECT * FROM dbo.[Etiket Veri] ('a,b', dbo.fn(1, 2), /* not an argument */ 1001, '')";
  const call = sqlFunctionCalls(sql).find((item) => item.name === "[dbo].[Etiket Veri]");
  expect(call?.arguments).toEqual([sql.indexOf("'a,b'"), sql.indexOf("dbo.fn"), sql.indexOf("1001"), sql.lastIndexOf("''")]);
});

it("suggests declared variables only in the current batch", () => {
  expect(declaredSqlVariables("DECLARE @old int;\nGO\n-- DECLARE @comment int\nDECLARE @Ürün int;\nSELECT 'DECLARE @fake int'"))
    .toEqual(["@Ürün"]);
});

describe("SQL suggestion ranking", () => {
  it("matches Turkish characters and separators, ranking exact and prefix matches first", () => {
    expect(rankSqlCompletions(["Eski Ürün_Kodu", "Ürün Kodu Arşivi", "Ürün_Kodu", "Sipariş"], "urunkodu", (name) => name))
      .toEqual(["Ürün_Kodu", "Ürün Kodu Arşivi", "Eski Ürün_Kodu"]);
  });
});

describe("automatic SQL aliases", () => {
  it("numbers repeated initials across JOIN lines and resets after a statement", () => {
    expect(automaticTableAlias("SELECT * FROM dbo.TBLISEMRI t\nJOIN dbo.TBLSTHAR ")).toBe("T2");
    expect(automaticTableAlias("SELECT * FROM dbo.TBLISEMRI T\nJOIN dbo.TBLSTHAR t2 ON 1=1\nJOIN dbo.TBLSTSABIT ")).toBe("T3");
    expect(automaticTableAlias("SELECT * FROM dbo.TBLISEMRI T;\nSELECT * FROM dbo.TBLSTHAR ")).toBe("T");
  });
  it("uses the first letter of a table", () => {
    expect(automaticTableAlias("SELECT * FROM Orders ")).toBe("O");
    expect(automaticTableAlias("LEFT JOIN dbo.TBLSTHAR ")).toBe("T");
    expect(automaticTableAlias("JOIN [dbo].[STOK_HAREKET] ")).toBe("SH");
    expect(automaticTableAlias("SELECT * FROM dbo.NTS_WM_SEVKPLAN NWS\n\nSELECT * FROM dbo.NTS_WM_SATIR ")).toBe("NWS");
    expect(automaticTableAlias("SELECT * FROM dbo.NTS_WM_SEVKPLAN NWS\nJOIN dbo.NTS_WM_SATIR ")).toBe("NWS2");
  });

  it("does not replace an existing alias", () => {
    expect(automaticTableAlias("SELECT * FROM Orders O ")).toBeNull();
  });

  it("maps aliases to their source tables", () => {
    const aliases = extractTableAliases("FROM TBLSTSABIT S LEFT JOIN dbo.TBLSTHAR AS H ON H.STOK_KODU = S.STOK_KODU");
    expect(aliases.get("S")).toBe("TBLSTSABIT");
    expect(aliases.get("H")).toBe("TBLSTHAR");
  });

  it("keeps schema information and bracketed aliases", () => {
    const references = extractTableReferences("SELECT * FROM [sales].[Orders] AS [o] WHERE o.");
    expect(references.get("O")).toEqual({ schema: "sales", name: "Orders" });
  });

  it("resolves an alias to the matching schema object", () => {
    const objects = [
      { schema: "dbo", name: "Orders", kind: "table" as const },
      { schema: "sales", name: "Orders", kind: "table" as const },
    ];
    expect(resolveAliasObject("SELECT * FROM sales.Orders O WHERE O.", "O", objects)?.schema).toBe("sales");
  });

  it("resolves a JOIN alias without dropping spaces or punctuation in the table name", () => {
    const orderDetails = { schema: "dbo", name: "Order Details", kind: "table" as const };
    const sql = "SELECT * FROM dbo.Orders o JOIN dbo.[Order Details] od ON o.OrderID=od.or";
    expect(resolveAliasObject(sql, "od", [orderDetails])).toBe(orderDetails);
    expect(resolveAliasObject("SELECT * FROM dbo.[Order Details]od\nWHERE od.", "od", [orderDetails])).toBe(orderDetails);
    expect(extractTableReferences("JOIN [satış].[Özel.Ürün]] Arşivi] AS [ür]").get("ÜR"))
      .toEqual({ schema: "satış", name: "Özel.Ürün] Arşivi" });
  });

  it("quotes names with spaces, Turkish characters or closing brackets", () => {
    expect(formatSqlIdentifier("Order Details")).toBe("[Order Details]");
    expect(formatSqlIdentifier("Ürünler")).toBe("[Ürünler]");
    expect(formatSqlIdentifier("Ürün]")).toBe("[Ürün]]]");
    expect(formatSqlIdentifier("Orders")).toBe("Orders");
  });
});

describe("definitionTargetAtOffset", () => {
  it("finds a stored procedure after EXEC", () => {
    const sql = "EXEC dbo.SUSKONCESI_HAZIRLIK_MKA";
    expect(definitionTargetAtOffset(sql, sql.length)).toBe("dbo.SUSKONCESI_HAZIRLIK_MKA");
  });

  it("finds a bracketed object under the cursor", () => {
    const sql = "SELECT * FROM [dbo].[Orders]";
    expect(definitionTargetAtOffset(sql, sql.length)).toBe("dbo.Orders");
  });
});


it("suggests routine parameters, the return table and comma-separated local declarations", () => {
  const script = `ALTER FUNCTION [dbo].[Rehber](@DEPO_KODU INT, @FILTRE varchar(50))
    RETURNS @RETTABLE TABLE (a int)
    AS BEGIN
      DECLARE @adet decimal(18, 2) = 1.0, @stok int;
      IF @DEPO_KODU > 0 SELECT @
    END`;
  expect(declaredSqlVariables(script)).toEqual(["@DEPO_KODU", "@FILTRE", "@RETTABLE", "@adet", "@stok"]);
  expect(sqlFunctionCalls(script).some((call) => call.name === "[dbo].[Rehber]")).toBe(false);
});

it("tracks the fifth parameter in an unfinished function call", () => {
  const text = "SELECT dbo.Rehber(1, COALESCE(2, 3), '', 'a,b', ";
  const call = sqlFunctionCalls(text).find((item) => item.name === "[dbo].[Rehber]");
  expect(call?.separators).toHaveLength(4);
  expect(call?.end).toBe(text.length);
});


it("runs only the last query when comments appear between statements", () => {
  const first = "SELECT * FROM dbo.Serials WHERE SerialNo = '202600810'";
  const last = "SELECT T.ItemCode FROM dbo.Items T\r\nJOIN dbo.Orders O ON O.Id = T.Id\r\nWHERE T.Id = 9751";
  const sql = first + "\r\n\r\n-- SELECT the earlier result\r\n\r\n/* note */\r\n-- final query\r\n" + last + "\r\n";
  expect(sqlStatementAt(sql, sql.length)).toEqual({ start: sql.indexOf(last), end: sql.indexOf(last) + last.length, sql: last });
  expect(sqlStatementAt(sql, first.length - 1).sql).toBe(first);
});

it("keeps UNION branches together across commented blank lines", () => {
  const sql = "SELECT 1\nUNION ALL\n\n-- second branch\nSELECT 2";
  expect(sqlStatementAt(sql, sql.length).sql).toBe(sql);
});

it("adds completed standalone fields to an existing GROUP BY", () => {
  const sql = "SELECT o.CustomerID, o.Na, SUM(o.Total) FROM Orders o GROUP BY o.CustomerID ORDER BY o.CustomerID";
  const start = sql.indexOf("o.Na");
  expect(groupByInsertion(sql, start, start + 4, "o.Name")).toBe(sql.indexOf(" ORDER"));
  expect(groupByInsertion(sql, start, start + 4, "o.CustomerID")).toBeUndefined();
  const aggregate = sql.indexOf("o.Total");
  expect(groupByInsertion(sql, aggregate, aggregate + 7, "o.Total")).toBeUndefined();
});

it("matches JOIN columns by name and keeps server spelling", () => {
  expect(matchingJoinColumns(["ISLEM_ID", "DESCRIPTION"], ["islem_id", "STATUS"])).toEqual([
    { left: "ISLEM_ID", right: "islem_id" },
  ]);
});

it("completes fields of a derived table at an outer alias access", async () => {
  const sql = "SELECT uak. FROM A a JOIN (SELECT SUM(t.Amount) TOTAL, t.ID FROM T t GROUP BY t.ID)UAK ON uak.ID=a.ID";
  expect((await resolveCompletionColumns(sql, "uak", [], sql.indexOf("uak.") + 4)).columns).toEqual(["TOTAL", "ID"]);
});

it("completes CTE fields and keeps UNION branch aliases isolated", async () => {
  const sql = "WITH c AS (SELECT a.ID FROM A a) SELECT x. FROM c x UNION ALL SELECT y.ID FROM c y";
  expect((await resolveCompletionColumns(sql, "x", [], sql.indexOf("x.") + 2)).columns).toEqual(["ID"]);
  expect((await resolveCompletionColumns(sql, "x", [], sql.indexOf("y.ID") + 2)).columns).toEqual([]);
});

it("expands qualified wildcards through CTEs and derived tables using metadata", async () => {
  const objects = [{ schema: "dbo", name: "Orders", kind: "table" as const, columns: ["OrderID", "CustomerID"] }];
  const sql = "WITH c AS (SELECT TOP 100 o.* FROM dbo.Orders o) SELECT d. FROM (SELECT c.* FROM c) d";
  expect((await resolveCompletionColumns(sql, "d", objects, sql.indexOf("d.") + 2)).columns).toEqual(["OrderID", "CustomerID"]);
});

it("offers UAK output fields through the actual Monaco completion provider", async () => {
  type Provider = Parameters<Monaco["languages"]["registerCompletionItemProvider"]>[1];
  let provider: Provider | undefined;
  const monaco = { languages: {
    registerCompletionItemProvider: (_language: string, value: Provider) => {
      provider = value;
      return { dispose() {} };
    },
    CompletionItemKind: { Field: 4 },
  } } as unknown as Monaco;
  registerSqlCompletionProvider(monaco, () => false);
  const sql = "SELECT t.FISNO, uak. FROM dbo.TBLSIPATRA T JOIN (SELECT SUM(T3.URETILENMIKTAR) URETMIKTAR, T3.ISEMRINO FROM dbo.TBLUAKMAS T3 GROUP BY T3.ISEMRINO)UAK ON T.FISNO=UAK.ISEMRINO";
  const offset = sql.indexOf("uak.") + 4;
  const position = { lineNumber: 1, column: offset + 1 };
  const model = {
    getValue: () => sql,
    getValueInRange: () => sql.slice(0, offset),
    getOffsetAt: () => offset,
    getWordUntilPosition: () => ({ word: "", startColumn: offset + 1, endColumn: offset + 1 }),
  };
  type ProviderArgs = Parameters<Provider["provideCompletionItems"]>;
  const result = await provider!.provideCompletionItems(model as unknown as ProviderArgs[0], position as ProviderArgs[1],
    {} as ProviderArgs[2], { isCancellationRequested: false } as ProviderArgs[3]);
  expect(result?.suggestions.map((item) => item.label)).toEqual(expect.arrayContaining(["URETMIKTAR", "ISEMRINO"]));
});

it("opens views in ALTER mode while preserving their comments and existing ALTER definitions", () => {
  expect(asAlterDefinition("CREATE VIEW dbo.v AS SELECT 1 AS id")).toBe("ALTER VIEW dbo.v AS SELECT 1 AS id");
  expect(asAlterDefinition("/* header */\nCREATE OR ALTER VIEW dbo.v AS SELECT 1 AS id")).toBe("/* header */\nALTER VIEW dbo.v AS SELECT 1 AS id");
  expect(asAlterDefinition("ALTER VIEW dbo.v AS SELECT 1 AS id")).toBe("ALTER VIEW dbo.v AS SELECT 1 AS id");
});

it("tracks positional and named procedure arguments without including the next statement", () => {
  const sql = "EXEC @result = [Other DB].dbo.DoWork N'a,b', -1, @Warehouse = 12; SELECT 1";
  const call = sqlRoutineCalls(sql).find((item) => item.procedure);
  expect(call?.name).toBe("[Other DB].[dbo].[DoWork]");
  expect(call?.arguments.map((offset) => sql.slice(offset).match(/^(?:N'a,b'|-1|@Warehouse)/)?.[0]))
    .toEqual(["N'a,b'", "-1", "@Warehouse"]);
  expect(call?.end).toBe(sql.indexOf(";"));
});

it("opens trigger definitions in ALTER mode", () => {
  expect(asAlterDefinition("-- scripted\nCREATE OR ALTER TRIGGER dbo.audit ON dbo.T AFTER UPDATE AS SELECT 1"))
    .toBe("-- scripted\nALTER TRIGGER dbo.audit ON dbo.T AFTER UPDATE AS SELECT 1");
});

it("suggests STOKKODU for the outer alias while correcting a mistyped column in INSERT SELECT", async () => {
  const sql = "INSERT INTO TBLDEPHAR (STOKKODU) SELECT A.STOKKODU FROM TBLDEPHAR A WITH (NOLOCK) WHERE EXISTS (SELECT 1 FROM NTS_WM_SAYIM N WHERE N.STOK_KODU = A.STOK_KODU)";
  const offset = sql.lastIndexOf("A.STOK_KODU") + "A.STOK_KODU".length;
  const objects = [{ schema: "dbo", name: "TBLDEPHAR", kind: "table" as const, columns: ["STOKKODU", "HUCREKODU"] }];
  const { columns } = await resolveCompletionColumns(sql, "A", objects, offset);
  expect(rankSqlCompletions(columns, "STOK_KODU", (column) => column)).toEqual(["STOKKODU"]);
});
