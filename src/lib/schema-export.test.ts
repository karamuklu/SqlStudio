import { afterEach, describe, expect, it, vi } from "vitest";
import { connectionApi } from "./connection-api";
import { exportSchema, safeDumpSegment, uploadSchema } from "./schema-export";
import type { ConnectionRequest } from "../types/connections";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("schema export", () => {
  it("keeps table and module scripts and marks missing definitions", async () => {
    const sets = Array.from({ length: 9 }, () => ({ columns: ["name", "definition"], rows: [] as (string | null)[][], truncated: false }));
    sets[1].rows.push(["dbo", "Çalışanlar", "CREATE TABLE [dbo].[Çalışanlar] ([Id] int);"]);
    sets[2].columns = ["schema_name", "object_name", "object_type", "missing_reason", "definition"];
    sets[2].rows.push(["dbo", "MyView", "VIEW", null, "CREATE VIEW dbo.MyView AS SELECT 1 AS Id;"], ["dbo", "Secret", "SQL_TRIGGER", "Encrypted", null]);
    const execute = vi.spyOn(connectionApi, "execute").mockResolvedValue({ resultSets: sets, succeeded: true, durationMs: 1, message: "" });

    const result = await exportSchema({ profile: { name: "Local SQL" } } as ConnectionRequest, "İş Yönetimi");
    expect(result.filename).toBe("İş_Yönetimi-schema.sql");
    expect(execute.mock.calls[0][0].profile.queryTimeoutSeconds).toBe(180);
    expect(result.files.map(({ folder, name }) => [folder, name])).toEqual([
      ["Tables", "dbo.Çalışanlar.sql"], ["Views", "dbo.MyView.sql"], ["Triggers", "dbo.Secret.sql"],
    ]);
    expect(result.missing).toBe(1);
    expect(JSON.parse(result.manifest)).toMatchObject({ connection: "Local SQL", database: "İş Yönetimi", missing: 1 });
    expect(result.files.find((file) => file.name === "dbo.Secret.sql")).toMatchObject({ missing: true, missingReason: "Encrypted" });
    expect(result.sql).toContain("CREATE TABLE [dbo].[Çalışanlar] ([Id] int);\nGO");
    expect(result.sql).toContain("CREATE VIEW dbo.MyView AS SELECT 1 AS Id;\nGO");
    expect(result.sql).toContain("-- dbo · Secret · SQL_TRIGGER — definition unavailable");
  });

  it("does not publish to public repositories", async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ private: false, visibility: "public" }));
    vi.stubGlobal("fetch", fetch);
    await expect(uploadSchema("owner/repo", "token", [])).rejects.toThrow("özel GitHub");
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("uploads grouped UTF-8 scripts in one commit without forcing the branch", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({ private: true, visibility: "private", default_branch: "main" }))
      .mockResolvedValueOnce(Response.json({ object: { sha: "parent" } }))
      .mockResolvedValueOnce(Response.json({ tree: { sha: "base" } }))
      .mockResolvedValueOnce(Response.json({ sha: "tree" }))
      .mockResolvedValueOnce(Response.json({ sha: "commit" }))
      .mockResolvedValueOnce(Response.json({}));
    vi.stubGlobal("fetch", fetch);

    const sql = "CREATE TABLE [Örnek] (Id int);";
    const root = await uploadSchema("owner/repo", "token", [{ folder: "Tables", name: "dbo.Örnek.sql", sql }], { connection: "LOCAL SQL", database: "Northwind", manifest: "{}" });
    expect(root).toMatch(/^schema-backups\/LOCAL_SQL\/Northwind_ddl\//);
    expect(JSON.parse(fetch.mock.calls[3][1].body)).toEqual({
      base_tree: "base", tree: [{ path: root + "/Tables/dbo.Örnek.sql", mode: "100644", type: "blob", content: sql }, { path: root + "/manifest.json", mode: "100644", type: "blob", content: "{}" }],
    });
    expect(JSON.parse(fetch.mock.calls[5][1].body)).toEqual({ sha: "commit", force: false });
  });
});

it("produces safe human-readable path segments and keeps missing files in the manifest", async () => {
  expect(safeDumpSegment("dbo.Çalışanlar")).toBe("dbo.Çalışanlar");
  expect(safeDumpSegment("CON.name")).toBe("_CON.name");
  expect(safeDumpSegment("../a\\b")).toBe("_a_b");
  expect(new TextEncoder().encode(safeDumpSegment("Ü".repeat(200), 70)).length).toBeLessThanOrEqual(70);
});

it("uploads large inventories in multiple trees before publishing a single commit", async () => {
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ private: true, visibility: "private", default_branch: "main" }))
    .mockResolvedValueOnce(Response.json({ object: { sha: "parent" } }))
    .mockResolvedValueOnce(Response.json({ tree: { sha: "base" } }))
    .mockResolvedValueOnce(Response.json({ sha: "first" }))
    .mockResolvedValueOnce(Response.json({ sha: "second" }))
    .mockResolvedValueOnce(Response.json({ sha: "commit" }))
    .mockResolvedValueOnce(Response.json({}));
  vi.stubGlobal("fetch", fetch);
  await uploadSchema("owner/repo", "token", Array.from({ length: 1001 }, (_, index) => ({ folder: "Tables", name: "dbo.T" + index + ".sql", sql: "SELECT 1;" })));
  expect(JSON.parse(fetch.mock.calls[3][1].body).tree).toHaveLength(1000);
  expect(JSON.parse(fetch.mock.calls[4][1].body)).toMatchObject({ base_tree: "first" });
  expect(JSON.parse(fetch.mock.calls[5][1].body)).toMatchObject({ tree: "second", parents: ["parent"] });
  expect(JSON.parse(fetch.mock.calls[6][1].body)).toEqual({ sha: "commit", force: false });
  vi.unstubAllGlobals();
});
