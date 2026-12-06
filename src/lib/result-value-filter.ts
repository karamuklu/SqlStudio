import type { SqlValue } from "../types/connections";

export interface ValueFilter {
  mode: "include" | "exclude";
  values: ReadonlySet<SqlValue>;
}

export function matchesValueFilter(filter: ValueFilter, value: SqlValue) {
  return filter.values.has(value) === (filter.mode === "include");
}

