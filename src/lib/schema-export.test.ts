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
    const sets = Array.from({ length: 6 }, () => ({ columns: ["name", "definition"], rows: [] as (string | null)[][], truncated: false }));
    sets[1].rows.push(["dbo.[Çalışanlar]", "CREATE TABLE [dbo].[Çalışanlar] ([Id] int);"]);
    sets[2].rows.push(["dbo.MyView", "CREATE VIEW dbo.MyView AS SELECT 1 AS Id;"], ["dbo.Secret", null]);
    vi.spyOn(connectionApi, "execute").mockResolvedValue({ resultSets: sets, succeeded: true, durationMs: 1, message: "" });

    const result = await exportSchema({} as ConnectionRequest, "İş Yönetimi");
    expect(result.filename).toBe("İş_Yönetimi-schema.sql");
    expect(result.missing).toBe(1);
    expect(result.sql).toContain("CREATE TABLE [dbo].[Çalışanlar] ([Id] int);\nGO");
    expect(result.sql).toContain("CREATE VIEW dbo.MyView AS SELECT 1 AS Id;\nGO");
    expect(result.sql).toContain("-- dbo.Secret — definition unavailable");
  });

  it("does not publish to public repositories", async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ private: false, visibility: "public" }));
    vi.stubGlobal("fetch", fetch);
    await expect(uploadSchema("owner/repo", "token", "CREATE TABLE T (Id int);", "schema.sql")).rejects.toThrow("özel GitHub");
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("uploads the UTF-8 script to a new path in a private repository", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({ private: true, visibility: "private" }))
      .mockResolvedValueOnce(new Response(null, { status: 201 }));
    vi.stubGlobal("fetch", fetch);

    const sql = "CREATE TABLE [Örnek] (Id int);";
    await uploadSchema("owner/repo", "token", sql, "Örnek-schema.sql");
    const [url, options] = fetch.mock.calls[1];
    expect(url).toMatch(/^https:\/\/api\.github\.com\/repos\/owner\/repo\/contents\/schema-backups\/.*-%C3%96rnek-schema\.sql$/);
    expect(options.method).toBe("PUT");
    expect(Buffer.from(JSON.parse(options.body).content, "base64").toString("utf8")).toBe(sql);
  });
});
