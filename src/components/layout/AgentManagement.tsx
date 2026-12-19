import { useState } from "react";
import { Button } from "../ui/button";
import { agentActionSql, agentDailyScheduleSql, agentStepSql, createAgentJob, updateAgentJob, type AgentAction, type AgentJobDraft } from "../../lib/management-sql";
import { useStudioStore } from "../../store/studio-store";
import type { ConnectionRequest, SqlValue } from "../../types/connections";

type Job = { id: string; name: string; description: string; enabled: boolean };
type Mode = "new" | "edit" | "step" | "schedule";
const fieldClass = "w-full rounded border border-border bg-background px-2 py-1.5 text-xs";

export function AgentManagement({ connection, job, steps, close }: {
  connection: ConnectionRequest; job?: Job; steps?: SqlValue[][]; close: () => void;
}) {
  const databases = useStudioStore((state) => state.availableDatabases);
  const activeDatabase = useStudioStore((state) => state.activeDatabase);
  const openScript = useStudioStore((state) => state.openGeneratedScript);
  const [mode, setMode] = useState<Mode>();
  const [draft, setDraft] = useState<AgentJobDraft>({ name: "", description: "", enabled: false, stepName: "Adım 1", database: activeDatabase, command: "", dailyTime: "" });
  const [stepId, setStepId] = useState<number>();
  const [scheduleName, setScheduleName] = useState("Daily");
  const [preview, setPreview] = useState<{ title: string; sql: string; connection: ConnectionRequest }>();
  const [error, setError] = useState("");

  function prepare(title: string, build: () => string) {
    setError("");
    setPreview(undefined);
    try { setPreview({ title, sql: build(), connection }); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
  }
  function choose(next: Mode) {
    setPreview(undefined);
    setError("");
    setStepId(undefined);
    setMode(next);
    setDraft({ name: next === "edit" ? job?.name ?? "" : "", description: next === "edit" ? job?.description ?? "" : "",
      enabled: false, stepName: "", database: activeDatabase, command: "", dailyTime: next === "schedule" ? "09:00" : "" });
  }
  function patch<K extends keyof AgentJobDraft>(key: K, value: AgentJobDraft[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
    setPreview(undefined);
  }
  function action(label: string, operation: AgentAction) {
    if (!job) return;
    setMode(undefined);
    prepare(label + " " + job.name, () => agentActionSql(job.id, operation));
  }
  function prepareDraft() {
    if (mode === "new") prepare("Yeni Agent işi", () => createAgentJob(draft));
    else if (job && mode === "edit") prepare("Agent işini düzenle", () => updateAgentJob(job.id, draft.name, draft.description));
    else if (job && mode === "step") prepare("Agent iş adımı", () => agentStepSql(job.id, draft, stepId));
    else if (job && mode === "schedule") prepare("Agent zamanlaması", () => agentDailyScheduleSql(job.id, scheduleName, draft.dailyTime));
  }

  return <section className="mt-3 space-y-2 border-t border-border pt-3 text-xs">
    <div className="flex flex-wrap gap-1">
      <Button variant="outline" onClick={() => choose("new")}>Yeni iş</Button>
      {job && <>
        <Button onClick={() => action("Başlat", "start")}>Başlat</Button>
        <Button onClick={() => action("Durdur", "stop")}>Durdur</Button>
        <Button onClick={() => action(job.enabled ? "Devre dışı bırak" : "Etkinleştir", job.enabled ? "disable" : "enable")}>{job.enabled ? "Devre dışı bırak" : "Etkinleştir"}</Button>
        <Button onClick={() => choose("edit")}>İş özellikleri</Button>
        <Button onClick={() => choose("step")}>T-SQL adımı</Button>
        <Button onClick={() => choose("schedule")}>Günlük zamanlama</Button>
        <Button className="text-red-500" onClick={() => action("Sil", "delete")}>İşi sil</Button>
      </>}
    </div>
    {mode && <div className="space-y-2 rounded border border-border p-3">
      {(mode === "new" || mode === "edit") && <div className="grid grid-cols-2 gap-2">
        <label>İş adı<input className={fieldClass} value={draft.name} onChange={(event) => patch("name", event.target.value)} /></label>
        <label>Açıklama<input className={fieldClass} value={draft.description} onChange={(event) => patch("description", event.target.value)} /></label>
      </div>}
      {mode === "new" && <label className="flex gap-2"><input type="checkbox" checked={draft.enabled} onChange={(event) => patch("enabled", event.target.checked)} /> Etkin oluştur</label>}
      {(mode === "new" || mode === "step") && <>
        {mode === "step" && <label>Mevcut T-SQL adımı (adım listesini açarak yükleyin)
          <select className={fieldClass} value={stepId ?? ""} onChange={(event) => {
            const row = steps?.find((item) => String(item[0]) === event.target.value && String(item[2]) === "TSQL");
            setStepId(row ? Number(row[0]) : undefined);
            setDraft((current) => ({ ...current, stepName: row ? String(row[1]) : "", database: row ? String(row[3] ?? activeDatabase) : activeDatabase, command: row ? String(row[4] ?? "") : "" }));
            setPreview(undefined);
          }}>
            <option value="">Yeni adım</option>
            {steps?.filter((row) => String(row[2]) === "TSQL").map((row) => <option key={String(row[0])} value={String(row[0])}>{row[0]}. {row[1]}</option>)}
          </select>
        </label>}
        <div className="grid grid-cols-2 gap-2">
          <label>Adım adı<input className={fieldClass} value={draft.stepName} onChange={(event) => patch("stepName", event.target.value)} /></label>
          <label>Veritabanı<input className={fieldClass} list="agent-databases" value={draft.database} onChange={(event) => patch("database", event.target.value)} />
            <datalist id="agent-databases">{databases.map((name) => <option key={name} value={name} />)}</datalist>
          </label>
        </div>
        <label>Komut<textarea className={fieldClass + " min-h-24 font-mono"} value={draft.command} onChange={(event) => patch("command", event.target.value)} /></label>
      </>}
      {mode === "schedule" && <label>Zamanlama adı<input className={fieldClass} value={scheduleName} onChange={(event) => { setScheduleName(event.target.value); setPreview(undefined); }} /></label>}
      {(mode === "new" || mode === "schedule") && <label>{mode === "new" ? "Günlük çalışma saati (isteğe bağlı)" : "Günlük çalışma saati"}
        <input type="time" className={fieldClass} value={draft.dailyTime} onChange={(event) => patch("dailyTime", event.target.value)} />
      </label>}
      <div className="flex gap-2">
        <Button variant="default" onClick={prepareDraft}>SQL hazırla</Button>
        <Button onClick={() => { setMode(undefined); setPreview(undefined); setError(""); }}>Vazgeç</Button>
      </div>
    </div>}
    {error && <p role="alert" className="text-red-500">{error}</p>}
    {preview && <div className="space-y-2 rounded border border-border p-2">
      <div className="font-semibold">{preview.title} · {preview.connection.profile.name} / msdb</div>
      <pre className="max-h-40 overflow-auto whitespace-pre-wrap bg-background p-2 font-mono">{preview.sql}</pre>
      <p className="text-muted">SQL editöründe açıp tamamını F5 ile çalıştırabilirsiniz.</p>
      <Button variant="default" disabled={preview.connection !== connection} onClick={() => {
        if (openScript(preview.connection, "msdb", preview.title + ".sql", preview.sql)) close();
        else setError("Bağlantı değişti. İşlemi yeniden hazırlayın.");
      }}>SQL editöründe aç</Button>
      <Button onClick={() => setPreview(undefined)}>Kapat</Button>
    </div>}
  </section>;
}
