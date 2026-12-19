export function sqlIdentifier(name: string) {
  if (!name.trim() || name.length > 128 || name.includes("\0")) throw new Error("Nesne adı 1–128 karakter olmalıdır.");
  return "[" + name.replaceAll("]", "]]") + "]";
}

export function sqlLiteral(value: string) {
  return "N'" + value.replaceAll("'", "''") + "'";
}

function jobName(value: string) {
  if (!value.trim() || value.length > 128 || value.includes("%") || value.includes("\0")) throw new Error("Geçerli bir iş adı girin (en fazla 128 karakter, % hariç).");
  return sqlLiteral(value);
}

function jobId(value: string) {
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)) throw new Error("Geçersiz iş kimliği.");
  return sqlLiteral(value);
}

function checkedAgentCommand(command: string) {
  return "DECLARE @rc int;\nEXEC @rc = " + command + ";\nIF @rc <> 0 THROW 50000, N'Agent işlem hatası.', 1;";
}

export type AgentAction = "start" | "stop" | "enable" | "disable" | "delete";
export function agentActionSql(id: string, action: AgentAction) {
  const target = "@job_id = " + jobId(id);
  switch (action) {
    case "start": return checkedAgentCommand("msdb.dbo.sp_start_job " + target);
    case "stop": return checkedAgentCommand("msdb.dbo.sp_stop_job " + target);
    case "enable": return checkedAgentCommand("msdb.dbo.sp_update_job " + target + ", @enabled = 1");
    case "disable": return checkedAgentCommand("msdb.dbo.sp_update_job " + target + ", @enabled = 0");
    case "delete": return checkedAgentCommand("msdb.dbo.sp_delete_job " + target + ", @delete_unused_schedule = 0, @delete_history = 0");
  }
}

export interface AgentJobDraft {
  name: string;
  description: string;
  enabled: boolean;
  stepName: string;
  database: string;
  command: string;
  dailyTime: string;
}

function stepArguments(draft: Pick<AgentJobDraft, "stepName" | "database" | "command">) {
  sqlIdentifier(draft.stepName);
  sqlIdentifier(draft.database);
  if (!draft.command.trim()) throw new Error("T-SQL komutu boş olamaz.");
  return "@step_name = " + sqlLiteral(draft.stepName) + ", @subsystem = N'TSQL', @database_name = " + sqlLiteral(draft.database) + ", @command = " + sqlLiteral(draft.command);
}

function dailyArguments(name: string, time: string) {
  sqlIdentifier(name);
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error("Günlük çalışma saatini SS:DD biçiminde girin.");
  return "@name = " + sqlLiteral(name) + ", @freq_type = 4, @freq_interval = 1, @active_start_time = " + Number(time.replace(":", "") + "00");
}

function transaction(statements: string[], before = "") {
  return "SET XACT_ABORT ON;\n" + before + "BEGIN TRY\n    BEGIN TRANSACTION;\n"
    + statements.map((statement) => "    " + statement).join("\n")
    + "\n    COMMIT TRANSACTION;\nEND TRY\nBEGIN CATCH\n    IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;\n    THROW;\nEND CATCH;";
}

export function createAgentJob(draft: AgentJobDraft) {
  if (draft.description.length > 512) throw new Error("Açıklama en fazla 512 karakter olabilir.");
  const steps = [
    "EXEC @rc = msdb.dbo.sp_add_job @job_name = " + jobName(draft.name) + ", @enabled = " + Number(draft.enabled) + ", @description = " + sqlLiteral(draft.description) + ", @job_id = @new_job OUTPUT;",
    "EXEC @rc = msdb.dbo.sp_add_jobstep @job_id = @new_job, @step_id = 1, " + stepArguments(draft) + ";",
    "EXEC @rc = msdb.dbo.sp_add_jobserver @job_id = @new_job;",
  ];
  if (draft.dailyTime) steps.push("EXEC @rc = msdb.dbo.sp_add_jobschedule @job_id = @new_job, " + dailyArguments("Daily", draft.dailyTime) + ";");
  return transaction(steps.flatMap((statement) => [statement, "IF @rc <> 0 THROW 50000, N'Agent işlem hatası.', 1;"]), "DECLARE @new_job uniqueidentifier, @rc int;\n");
}

export function updateAgentJob(id: string, name: string, description: string) {
  if (description.length > 512) throw new Error("Açıklama en fazla 512 karakter olabilir.");
  return checkedAgentCommand("msdb.dbo.sp_update_job @job_id = " + jobId(id) + ", @new_name = " + jobName(name) + ", @description = " + sqlLiteral(description));
}

export function agentStepSql(id: string, draft: Pick<AgentJobDraft, "stepName" | "database" | "command">, stepId?: number) {
  if (stepId !== undefined && (!Number.isSafeInteger(stepId) || stepId < 1)) throw new Error("Geçersiz iş adımı.");
  return checkedAgentCommand("msdb.dbo." + (stepId === undefined ? "sp_add_jobstep" : "sp_update_jobstep")
    + " @job_id = " + jobId(id) + (stepId === undefined ? "" : ", @step_id = " + stepId) + ", " + stepArguments(draft));
}

export function agentDailyScheduleSql(id: string, name: string, time: string) {
  return checkedAgentCommand("msdb.dbo.sp_add_jobschedule @job_id = " + jobId(id) + ", " + dailyArguments(name, time));
}

export const designTypes = ["int", "bigint", "smallint", "tinyint", "bit", "decimal", "numeric", "money", "smallmoney",
  "float", "real", "date", "datetime", "datetime2", "datetimeoffset", "time", "smalldatetime", "char", "varchar",
  "nchar", "nvarchar", "binary", "varbinary", "uniqueidentifier", "xml"] as const;
export const integerTypes = ["int", "bigint", "smallint", "tinyint"];
const lengths = ["char", "varchar", "nchar", "nvarchar", "binary", "varbinary"];
const scales = ["time", "datetime2", "datetimeoffset"];
export function typeParameters(type: string) {
  if (lengths.includes(type)) return "50";
  if (type === "decimal" || type === "numeric") return "18,2";
  if (scales.includes(type)) return "7";
  if (type === "float") return "53";
  return "";
}

export interface DesignColumn {
  id: string;
  name: string;
  type: string;
  params: string;
  nullable: boolean;
  identity: boolean;
  primary: boolean;
  locked?: boolean;
  collation?: string;
  defaultDefinition?: string;
}

function numberParam(value: string, min: number, max: number) {
  if (!/^\d+$/.test(value) || Number(value) < min || Number(value) > max) throw new Error("Geçersiz veri tipi boyutu: " + value);
  return Number(value);
}

export function columnType(column: DesignColumn) {
  const type = column.type.toLowerCase();
  if (!(designTypes as readonly string[]).includes(type)) throw new Error("Desteklenmeyen veri tipi: " + type);
  const params = column.params.trim().toLowerCase();
  if (lengths.includes(type)) {
    if (params === "max" && ["varchar", "nvarchar", "varbinary"].includes(type)) return type + "(max)";
    return type + "(" + numberParam(params, 1, type.startsWith("n") ? 4000 : 8000) + ")";
  }
  if (type === "decimal" || type === "numeric") {
    const [precision, scale, extra] = params.split(",").map((part) => part.trim());
    if (extra !== undefined || scale === undefined) throw new Error("Hassasiyet ve ölçek biçimi örnek: 18,2.");
    const p = numberParam(precision, 1, 38);
    return type + "(" + p + "," + numberParam(scale, 0, p) + ")";
  }
  if (scales.includes(type)) return type + "(" + numberParam(params, 0, 7) + ")";
  if (type === "float") return type + "(" + numberParam(params, 1, 53) + ")";
  if (params) throw new Error(type + " için boyut girilemez.");
  return type;
}

function columnDefinition(column: DesignColumn, creating: boolean) {
  if (column.identity && (!integerTypes.includes(column.type) || column.nullable)) throw new Error("IDENTITY için tam sayı ve NOT NULL seçin.");
  if (column.primary && column.nullable) throw new Error("Primary key kolonları NOT NULL olmalıdır.");
  const type = columnType(column);
  const collation = column.collation && /^(?:n?varchar|n?char)\(/.test(type)
    ? " COLLATE " + sqlIdentifier(column.collation) : "";
  return sqlIdentifier(column.name) + " " + type + collation
    + (creating && column.identity ? " IDENTITY(1,1)" : "") + (column.nullable ? " NULL" : " NOT NULL");
}

export interface TableBaseline {
  objectId: number;
  modified: string;
  columns: DesignColumn[];
}

export function tableDesignSql(schema: string, name: string, columns: DesignColumn[], baseline?: TableBaseline) {
  const table = sqlIdentifier(schema) + "." + sqlIdentifier(name);
  if (!columns.length) throw new Error("En az bir kolon gereklidir.");
  const names = columns.map((column) => sqlIdentifier(column.name).toUpperCase());
  if (new Set(names).size !== names.length) throw new Error("Aynı kolon adı birden fazla kullanılamaz.");
  if (columns.filter((column) => column.identity).length > 1) throw new Error("Bir tabloda yalnızca bir IDENTITY kolonu olabilir.");
  if (!baseline) {
    const definitions = columns.map((column) => columnDefinition(column, true));
    const primary = columns.filter((column) => column.primary);
    if (primary.length) definitions.push("PRIMARY KEY (" + primary.map((column) => sqlIdentifier(column.name)).join(", ") + ")");
    return "CREATE TABLE " + table + " (\n    " + definitions.join(",\n    ") + "\n);";
  }
  if (!Number.isSafeInteger(baseline.objectId) || baseline.objectId <= 0 || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3}$/.test(baseline.modified)) throw new Error("Tablo metadata bilgisi geçersiz.");
  const statements: string[] = [];
  const old = new Map(baseline.columns.map((column) => [column.id, column]));
  for (const column of baseline.columns) {
    const next = columns.find((item) => item.id === column.id);
    if (column.locked && (!next || JSON.stringify(next) !== JSON.stringify(column))) throw new Error(column.name + " özel bir kolon; tasarım ekranından değiştirilemez.");
    if (!next) statements.push("ALTER TABLE " + table + " DROP COLUMN " + sqlIdentifier(column.name) + ";");
  }
  for (const column of columns) {
    const previous = old.get(column.id);
    if (!previous) {
      if (column.primary) throw new Error("Var olan tabloda primary key değişikliği bu ekranda desteklenmiyor.");
      statements.push("ALTER TABLE " + table + " ADD " + columnDefinition(column, true) + ";");
      continue;
    }
    if (previous.name !== column.name || previous.identity !== column.identity || previous.primary !== column.primary) throw new Error("Mevcut kolonun adı, IDENTITY veya primary key özelliği değiştirilemez.");
    if (!column.locked && (previous.type !== column.type || previous.params !== column.params || previous.nullable !== column.nullable)) {
      statements.push("ALTER TABLE " + table + " ALTER COLUMN " + columnDefinition(column, false) + ";");
    }
  }
  if (!statements.length) throw new Error("Uygulanacak değişiklik yok.");
  const guard = "IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE object_id = " + baseline.objectId
    + " AND object_id = OBJECT_ID(" + sqlLiteral(table) + ", N'U') AND CONVERT(nvarchar(23), modify_date, 121) = "
    + sqlLiteral(baseline.modified) + ") THROW 50001, N'Tablo değişmiş. Tasarımı yeniden yükleyin.', 1;";
  return transaction([guard, ...statements]);
}
