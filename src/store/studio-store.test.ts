import { afterEach, expect, it, vi } from "vitest";
import { connectionApi } from "../lib/connection-api";
import type { ConnectionRequest } from "../types/connections";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("restores the query tab database and uses it for both execution and estimation", async () => {
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => undefined });
  vi.spyOn(connectionApi, "objects").mockImplementation(async (_, database) => ({ database, objects: [] }));
  const execution = vi.spyOn(connectionApi, "execute").mockResolvedValue({ succeeded: true, resultSets: [], durationMs: 0, message: "" });
  const estimation = vi.spyOn(connectionApi, "executionPlan").mockResolvedValue(["<ShowPlanXML/>"]);
  const { useStudioStore } = await import("./studio-store");
  const connection = { profile: { id: "first", name: "Server", database: "AVRASYA", environment: "development" } } as ConnectionRequest;

  await useStudioStore.getState().activateConnection(connection, ["AVRASYA", "Other"]);
  useStudioStore.getState().addQueryTab();
  await useStudioStore.getState().setActiveDatabase("Other");
  expect(useStudioStore.getState().queryTabs.map((tab) => tab.database)).toEqual(["AVRASYA", "Other"]);
  useStudioStore.getState().setActiveQueryTab("query-1");
  useStudioStore.getState().updateQueryContent("query-1", "SELECT 1");
  expect(useStudioStore.getState().activeDatabase).toBe("AVRASYA");

  await useStudioStore.getState().showExecutionPlan();
  expect(estimation).toHaveBeenCalledWith(connection, "AVRASYA", "SELECT 1");
  expect(execution).not.toHaveBeenCalled();
  await useStudioStore.getState().runActiveQuery();
  expect(execution).toHaveBeenCalledWith(connection, "AVRASYA", "SELECT 1");

  await useStudioStore.getState().setActiveDatabase("Other");
  await useStudioStore.getState().activateConnection(connection, ["AVRASYA", "Other"], true);
  const state = useStudioStore.getState();
  expect(state.queryTabs.find((tab) => tab.id === "query-1")).toMatchObject({ content: "SELECT 1", database: "Other" });
  expect(state.queryTabs.find((tab) => tab.id === state.activeQueryTab)).toMatchObject({
    content: "", database: "AVRASYA", connectionId: "first",
  });
});

it("opens generated SQL on the captured target without executing it and rejects a changed connection", async () => {
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => undefined });
  vi.spyOn(connectionApi, "objects").mockImplementation(async (_, database) => ({ database, objects: [] }));
  const execution = vi.spyOn(connectionApi, "execute").mockResolvedValue({ succeeded: true, resultSets: [], durationMs: 0, message: "" });
  const { useStudioStore } = await import("./studio-store");
  const request = { profile: { id: "designer", name: "Server", database: "master", environment: "development" } } as ConnectionRequest;
  await useStudioStore.getState().activateConnection(request, ["master", "msdb", "App"]);
  const sql = "EXEC msdb.dbo.sp_start_job @job_name = N'Test';";
  expect(useStudioStore.getState().openGeneratedScript(request, "msdb", "Agent.sql", sql)).toBe(true);
  const state = useStudioStore.getState();
  expect(state.queryTabs.find((tab) => tab.id === state.activeQueryTab)).toMatchObject({ content: sql, database: "msdb", connectionId: "designer" });
  expect(execution).not.toHaveBeenCalled();
  await state.runActiveQuery();
  expect(execution).toHaveBeenCalledWith(request, "msdb", sql);
  const changed = { ...request, profile: { ...request.profile, id: "other" } };
  await useStudioStore.getState().activateConnection(changed, ["master"]);
  expect(useStudioStore.getState().openGeneratedScript(request, "App", "Table.sql", "CREATE TABLE T(ID int);")).toBe(false);
});

it("opens Messages on server failure even if SQL Server already returned metadata or rows", async () => {
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => undefined });
  vi.spyOn(connectionApi, "objects").mockImplementation(async (_, database) => ({ database, objects: [] }));
  const message = "SQL Server hata 512 (Seviye 16, Durum 1, Satır 1)\nSubquery returned more than 1 value.";
  const metadata = { columns: ["id"], rows: [], truncated: false };
  const partial = { ...metadata, rows: [[1]] };
  const execute = vi.spyOn(connectionApi, "execute")
    .mockResolvedValueOnce({ succeeded: false, resultSets: [metadata], durationMs: 1, message })
    .mockResolvedValueOnce({ succeeded: false, resultSets: [partial], durationMs: 1, message })
    .mockRejectedValueOnce("Incorrect syntax near 'FROM'.")
    .mockResolvedValueOnce({ succeeded: true, resultSets: [metadata], durationMs: 1, message: "0 rows" });
  const { useStudioStore } = await import("./studio-store");
  const request = { profile: { id: "errors", name: "Server", database: "Test", environment: "development" } } as ConnectionRequest;
  await useStudioStore.getState().activateConnection(request, ["Test"], true);
  expect(useStudioStore.getState().resultsVisible).toBe(true);
  useStudioStore.getState().toggleResultsVisibility();
  expect(useStudioStore.getState().resultsVisible).toBe(false);
  useStudioStore.getState().toggleResultsVisibility();
  expect(useStudioStore.getState().resultsVisible).toBe(true);
  for (const expected of [metadata, partial]) {
    useStudioStore.getState().toggleResultsVisibility();
    await useStudioStore.getState().runActiveQuery("SELECT (SELECT id FROM dbo.T)");
    const state = useStudioStore.getState();
    expect(state.activeResultTab).toBe("messages");
    expect(state.resultsVisible).toBe(true);
    expect(state.queryResult.message).toBe(message);
    expect(state.queryResult.resultSets).toEqual([expected]);
  }
  await useStudioStore.getState().runActiveQuery("SELECT FROM");
  expect(useStudioStore.getState().activeResultTab).toBe("messages");
  expect(useStudioStore.getState().queryResult.message).toContain("Incorrect syntax");
  useStudioStore.getState().toggleResultsVisibility();
  await useStudioStore.getState().runActiveQuery("SELECT id FROM dbo.T WHERE 1=0");
  expect(useStudioStore.getState().resultsVisible).toBe(false);
  useStudioStore.getState().toggleResultsVisibility();
  expect(useStudioStore.getState().activeResultTab).toBe("results");
  expect(execute).toHaveBeenCalledTimes(4);
});

it("refreshes visible catalog objects without replacing open query tabs or results", async () => {
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => undefined });
  const objects = vi.spyOn(connectionApi, "objects").mockImplementation(async (_, database) => ({ database, objects: [] }));
  const { useStudioStore } = await import("./studio-store");
  const request = { profile: { id: "refresh", name: "Server", database: "Main", environment: "development" } } as ConnectionRequest;
  await useStudioStore.getState().activateConnection(request, ["Main", "Hidden"], true);
  await useStudioStore.getState().loadDatabaseObjects("Hidden");
  useStudioStore.getState().setVisibleDatabaseSelection(["Main"]);
  const before = useStudioStore.getState();
  before.updateQueryContent(before.activeQueryTab, "SELECT 1");
  const { queryTabs, activeQueryTab, queryResult } = useStudioStore.getState();
  objects.mockClear();
  await useStudioStore.getState().refreshExplorer();
  expect(objects).toHaveBeenCalledExactlyOnceWith(request, "Main");
  expect(useStudioStore.getState()).toMatchObject({ queryTabs, activeQueryTab, queryResult, activeDatabase: "Main" });
});
