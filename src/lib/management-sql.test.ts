import { describe, expect, it } from "vitest";
import { agentActionSql, agentDailyScheduleSql, agentStepSql, columnType, createAgentJob, tableDesignSql, type DesignColumn } from "./management-sql";

const id = "b3d55b4f-b8e2-4020-b3ff-5deba9a2c1d0";
const column = (overrides: Partial<DesignColumn> = {}): DesignColumn => ({
  id: "1", name: "ID", type: "int", params: "", nullable: false, identity: false, primary: false, ...overrides,
});

describe("management scripts", () => {
  it("uses stable job IDs and preserves shared schedules and history on delete", () => {
    expect(agentActionSql(id, "start")).toContain("sp_start_job @job_id = N'" + id + "'");
    expect(agentActionSql(id, "disable")).toContain("@enabled = 0");
    expect(agentActionSql(id, "delete")).toContain("@delete_unused_schedule = 0, @delete_history = 0");
    expect(() => agentActionSql("bad", "stop")).toThrow();
  });

  it("escapes Unicode job fields and preserves multi-line command text in a transactional creation", () => {
    const sql = createAgentJob({ name: "İş'in adı", description: "Test", enabled: false, stepName: "Adım", database: "DB",
      command: "SELECT N'a\nb''c';", dailyTime: "08:30" });
    expect(sql).toContain("N'İş''in adı'");
    expect(sql).toContain("@command = N'SELECT N''a\nb''''c'';'");
    expect(sql).toContain("@active_start_time = 83000");
    expect(sql).toContain("sp_add_jobserver");
    expect(sql).toContain("ROLLBACK TRANSACTION");
    expect(() => agentDailyScheduleSql(id, "Daily", "25:00")).toThrow();
    expect(agentStepSql(id, { stepName: "a", database: "DB", command: "SELECT 1" }, 2)).toContain("sp_update_jobstep");
  });

  it("creates a new table with escaped identifiers, identity and composite primary key", () => {
    const sql = tableDesignSql("dbo", "Örnek] tablo", [
      column({ identity: true, primary: true }),
      column({ id: "2", name: "İş Kodu", type: "nvarchar", params: "50", primary: true }),
    ]);
    expect(sql).toContain("CREATE TABLE [dbo].[Örnek]] tablo]");
    expect(sql).toContain("[ID] int IDENTITY(1,1) NOT NULL");
    expect(sql).toContain("PRIMARY KEY ([ID], [İş Kodu])");
    expect(() => columnType(column({ type: "decimal", params: "7,8" }))).toThrow();
    expect(() => columnType(column({ type: "nvarchar", params: "50); DROP TABLE dbo.X" }))).toThrow();
  });

  it("generates only changed columns and guards the captured table definition", () => {
    const original = [column(), column({ id: "2", name: "Name", type: "varchar", params: "20", nullable: true, collation: "Latin1_General_CI_AS" }), column({ id: "3", name: "Old" })];
    const baseline = { objectId: 123, modified: "2026-12-19 14:08:15.123", columns: original };
    const sql = tableDesignSql("dbo", "Test", [original[0], { ...original[1], params: "80" }, column({ id: "4", name: "New", nullable: true })], baseline);
    expect(sql).toContain("object_id = 123");
    expect(sql).toContain("2026-12-19 14:08:15.123");
    expect(sql).toContain("DROP COLUMN [Old]");
    expect(sql).toContain("ALTER COLUMN [Name] varchar(80) COLLATE [Latin1_General_CI_AS] NULL");
    expect(sql).toContain("ADD [New] int NULL");
    expect(sql).not.toContain("ALTER COLUMN [ID]");
    expect(() => tableDesignSql("dbo", "Test", original, baseline)).toThrow("değişiklik");
    expect(() => tableDesignSql("dbo", "Test", [original[1]], { ...baseline, columns: [{ ...original[0], locked: true }, original[1]] })).toThrow("özel");
  });
});
