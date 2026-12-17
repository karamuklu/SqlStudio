import { afterEach, describe, expect, it, vi } from "vitest";
import { connectionApi } from "./connection-api";
import { exportSchema, uploadSchema } from "./schema-export";
import type { ConnectionRequest } from "../types/connections";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("schema export", () => {
  it("keeps table and module scripts and marks missing definitions", async () => {
    const sets = Array.from({ length: 9 }, () => ({ columns: ["name", "definition"], rows: [] as (string | null)[][], truncated: false }));
    sets[1].rows.push(["dbo", "Çalışanlar", "CREATE TABLE [dbo].[Çalışanlar] ([Id] int);"]);
    sets[2].rows.push(["dbo", "MyView", "VIEW", "CREATE VIEW dbo.MyView AS SELECT 1 AS Id;"], ["dbo", "Secret", "SQL_TRIGGER", null]);
    vi.spyOn(connectionApi, "execute").mockResolvedValue({ resultSets: sets, succeeded: true, durationMs: 1, message: "" });

    const result = await exportSchema({} as ConnectionRequest, "İş Yönetimi");
    expect(result.filename).toBe("İş_Yönetimi-schema.sql");
    expect(result.files.map(({ folder, name }) => [folder, name])).toEqual([
      ["Tables", "obj-dbo.Çalışanlar.sql"], ["Views", "obj-dbo.MyView.sql"], ["Triggers", "obj-dbo.Secret.sql"],
    ]);
    expect(result.missing).toBe(1);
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
    const root = await uploadSchema("owner/repo", "token", [{ folder: "Tables", name: "obj-Örnek.sql", sql }]);
    expect(root).toMatch(/^schema-backups\//);
    expect(JSON.parse(fetch.mock.calls[3][1].body)).toEqual({
      base_tree: "base", tree: [{ path: root + "/Tables/obj-Örnek.sql", mode: "100644", type: "blob", content: sql }],
    });
    expect(JSON.parse(fetch.mock.calls[5][1].body)).toEqual({ sha: "commit", force: false });
  });
});
