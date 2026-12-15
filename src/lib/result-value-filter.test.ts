import { expect, it } from "vitest";
import { matchesValueFilter, normalizeValueFilter, type ValueFilter } from "./result-value-filter";

it("matches multiple warehouse codes exactly and preserves SQL null and empty-string distinctions", () => {
  const filter: ValueFilter = { mode: "include", values: new Set([1, 7, null]) };
  expect([1, 7, 10, "1", "", null].filter((value) => matchesValueFilter(filter, value))).toEqual([1, 7, null]);
});

it("uses explicit include or exclude rules even when no values are marked", () => {
  expect(matchesValueFilter({ mode: "include", values: new Set() }, 1)).toBe(false);
  expect(matchesValueFilter({ mode: "exclude", values: new Set() }, 1)).toBe(true);
  expect(matchesValueFilter({ mode: "exclude", values: new Set([1]) }, 1)).toBe(false);
  expect(matchesValueFilter({ mode: "exclude", values: new Set([1]) }, 10)).toBe(true);
});

it("keeps a filter that excludes all rows and removes a filter that includes every value", () => {
  const available = [1, 7, null];
  const excludesAll: ValueFilter = { mode: "include", values: new Set() };
  expect(normalizeValueFilter(excludesAll, available)).toBe(excludesAll);
  expect(normalizeValueFilter({ mode: "include", values: new Set(available) }, available)).toBeUndefined();
  expect(normalizeValueFilter({ mode: "exclude", values: new Set(available) }, available)).toBeDefined();
});
