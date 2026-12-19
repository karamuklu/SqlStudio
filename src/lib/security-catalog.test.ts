import { expect, it } from "vitest";
import { securityTabs, securityTarget } from "./security-catalog";

it("routes server security to master and database security to the selected database", () => {
  expect(securityTarget(0, "ERP").database).toBe("master");
  expect(securityTarget(2, "ERP").database).toBe("master");
  expect(securityTarget(3, "ERP").database).toBe("ERP");
  expect(securityTarget(5, "ERP").sql).toContain("sys.database_permissions");
  expect(() => securityTarget(6, "ERP")).toThrow();
});

it("uses read-only metadata queries without reading password hashes", () => {
  expect(securityTabs).toHaveLength(6);
  for (const tab of securityTabs) {
    expect(tab.sql.trim()).toMatch(/^SELECT\b/i);
    expect(tab.sql).not.toMatch(/\b(?:INSERT|UPDATE|DELETE|ALTER|CREATE|DROP|EXEC|password_hash)\b/i);
  }
});
