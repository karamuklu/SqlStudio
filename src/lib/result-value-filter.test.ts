import { expect, it } from "vitest";
import { matchesValueFilter, type ValueFilter } from "./result-value-filter";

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
