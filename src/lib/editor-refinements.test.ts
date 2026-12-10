import { expect, it } from "vitest";
import { normalizeValueFilter } from "./result-value-filter";
import { sqlParameterTarget } from "./sql-language";

it("clears filters with no values checked and preserves NULL and empty text selections", () => {
  expect(normalizeValueFilter({ mode: "include", values: new Set() }, [null, ""])).toBeUndefined();
  expect(normalizeValueFilter({ mode: "exclude", values: new Set([null, ""]) }, [null, ""])).toBeUndefined();
  const filter = { mode: "include" as const, values: new Set([null, ""]) };
  expect(normalizeValueFilter(filter, [null, "", "a"])).toBe(filter);
});

it("resolves parameter metadata using the qualified database without accepting linked-server names", () => {
  expect(sqlParameterTarget("Main", "[Demo.A].[dbo].[F]]x]")).toEqual({ database: "Demo.A", identifier: "[dbo].[F]]x]" });
  expect(sqlParameterTarget("Main", "[dbo].[F]")).toEqual({ database: "Main", identifier: "[dbo].[F]" });
  expect(sqlParameterTarget("Main", "[Server].[Other].[dbo].[F]")).toBeUndefined();
});
