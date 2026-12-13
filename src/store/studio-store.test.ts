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
