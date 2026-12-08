import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { historyId, readQueryHistory, saveQueryVersion } from "./query-history";

beforeEach(() => {
  const data = new Map<string, string>();
  vi.stubGlobal("window", { clearTimeout });
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
  });
});
afterEach(() => vi.unstubAllGlobals());

it("retains distinct versions for the same tab without mixing other tabs", () => {
  const query = { id: "query-1", title: "Sorgu 1.sql", database: "SMARTWM", content: "SELECT 1" };
  expect(saveQueryVersion(query)).toBe(true);
  expect(saveQueryVersion(query)).toBe(true);
  expect(saveQueryVersion({ ...query, content: "SELECT 1; SELECT 2;" })).toBe(true);
  expect(saveQueryVersion({ ...query, id: "query-2" })).toBe(true);
  expect(readQueryHistory().filter((version) => version.queryId === historyId(query.id)).map((version) => version.content))
    .toEqual(["SELECT 1; SELECT 2;", "SELECT 1"]);
});
