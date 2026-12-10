import type { SqlValue } from "../types/connections";

export interface ValueFilter {
  mode: "include" | "exclude";
  values: ReadonlySet<SqlValue>;
}

export function matchesValueFilter(filter: ValueFilter, value: SqlValue) {
  return filter.values.has(value) === (filter.mode === "include");
}


export function normalizeValueFilter(filter: ValueFilter, available: Iterable<SqlValue>) {
  for (const value of available) {
    if (matchesValueFilter(filter, value)) return filter.mode === "exclude" && !filter.values.size ? undefined : filter;
  }
  return undefined;
}
