import { expect, it } from "vitest";
import { sqlDiagnostics } from "./sql-diagnostics";

it("ignores delimiters in escaped strings, bracketed identifiers and nested comments", () => {
  expect(sqlDiagnostics("SELECT 'a''(', [a]](b] /* /* ) */ ) */ -- (")).toEqual([]);
});

it("marks the exact offsets of unmatched delimiters", () => {
  expect(sqlDiagnostics("SELECT ) + (1").map((issue) => issue.offset)).toEqual([7, 11]);
  expect(sqlDiagnostics("SELECT 'broken")[0]?.offset).toBe(7);
});
