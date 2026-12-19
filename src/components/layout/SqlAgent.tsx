import { useRef, useState } from "react";
import { CalendarClock } from "lucide-react";
import { connectionApi } from "../../lib/connection-api";
import { useStudioStore } from "../../store/studio-store";
import type { SqlValue } from "../../types/connections";
import { AgentManagement } from "./AgentManagement";
import { Button } from "../ui/button";

const jobsSql = `
SELECT TOP (500) CONVERT(nvarchar(36), j.job_id), j.name, j.enabled, h.run_date, h.run_time, h.run_status, j.description
FROM dbo.sysjobs_view AS j
OUTER APPLY (
    SELECT TOP (1) run_date, run_time, run_status
    FROM dbo.sysjobhistory
    WHERE job_id = j.job_id AND step_id = 0
    ORDER BY instance_id DESC
) AS h
ORDER BY j.name, j.job_id
`;
function jobPredicate(jobId: string) {
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(jobId)) {
    throw new Error("Geçersiz SQL Agent iş kimliği.");
  }
  return "j.job_id = CONVERT(uniqueidentifier, '" + jobId + "')";
}

function historySql(jobId: string) {
  return `
SELECT TOP (50) h.instance_id, h.run_date, h.run_time, h.run_status, h.run_duration,
       CONVERT(nvarchar(4000), h.message)
FROM dbo.sysjobhistory AS h
JOIN dbo.sysjobs_view AS j ON j.job_id = h.job_id
WHERE ${jobPredicate(jobId)} AND h.step_id = 0
ORDER BY h.instance_id DESC
`;
}

function stepsSql(jobId: string) {
  return `
SELECT s.step_id, s.step_name, s.subsystem, s.database_name, s.command, s.retry_attempts, s.retry_interval
FROM dbo.sysjobsteps AS s
JOIN dbo.sysjobs_view AS j ON j.job_id = s.job_id
WHERE ${jobPredicate(jobId)}
ORDER BY s.step_id
`;
}

function schedulesSql(jobId: string) {
  return `
SELECT s.schedule_id, s.name, s.enabled, s.freq_type, s.freq_interval, s.freq_recurrence_factor,
       s.freq_relative_interval, s.freq_subday_type, s.freq_subday_interval,
       s.active_start_time, s.active_end_time, js.next_run_date, js.next_run_time
FROM dbo.sysjobschedules AS js
JOIN dbo.sysschedules AS s ON s.schedule_id = js.schedule_id
JOIN dbo.sysjobs_view AS j ON j.job_id = js.job_id
WHERE ${jobPredicate(jobId)}
ORDER BY s.name, s.schedule_id
`;
}

function scheduleTime(value: SqlValue) {
  if (value === null) return "—";
  const clock = String(value).padStart(6, "0");
  return clock.slice(0, 2) + ":" + clock.slice(2, 4) + ":" + clock.slice(4);
}

function recurrence(type: SqlValue, interval: SqlValue, factor: SqlValue, relative: SqlValue) {
  const days = ["Pazar", "Pazartesi", "Salı", "Çarşamba", "Perşembe", "Cuma", "Cumartesi"];
  switch (Number(type)) {
    case 1: return "Bir kez";
    case 4: return interval + " günde bir";
    case 8: return factor + " haftada bir · " + days.filter((_, index) => Number(interval) & (1 << index)).join(", ");
    case 16: return factor + " ayda bir · " + interval + ". gün";
    case 32: {
      const order: Record<number, string> = { 1: "İlk", 2: "İkinci", 4: "Üçüncü", 8: "Dördüncü", 16: "Son" };
      const day = [...days, "Gün", "Hafta içi", "Hafta sonu"][Number(interval) - 1];
      return factor + " ayda bir · " + (order[Number(relative)] ?? "?") + " " + (day ?? "?");
    }
    case 64: return "Agent başladığında";
    case 128: return "Sunucu boşta olduğunda";
    default: return String(type ?? "—");
  }
}

const statuses = ["Başarısız", "Başarılı", "Yeniden deneme", "İptal", "Çalışıyor"];
function lastRun(date: SqlValue, time: SqlValue) {
  if (!date || time === null) return "—";
  const day = String(date);
  const clock = String(time).padStart(6, "0");
  return `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6)} ${clock.slice(0, 2)}:${clock.slice(2, 4)}:${clock.slice(4)}`;
}

export function SqlAgent() {
  const dialog = useRef<HTMLDialogElement>(null);
  const revision = useRef(0);
  const connection = useStudioStore((state) => state.activeConnectionRequest);
  const [snapshot, setSnapshot] = useState<{ connection: typeof connection; rows?: SqlValue[][]; error?: string }>();
  const [busy, setBusy] = useState(false);
  const historyRevision = useRef(0);
  const [history, setHistory] = useState<{ connection: typeof connection; name: string; jobId: string; rows?: SqlValue[][]; error?: string }>();
  const [details, setDetails] = useState<{ connection: typeof connection; jobId: string; kind: "steps" | "schedules"; rows?: SqlValue[][]; error?: string }>();
  const stepsRevision = useRef(0);
  const [detailTab, setDetailTab] = useState<"history" | "steps" | "schedules">("history");

  async function loadHistory(jobId: string, name: string) {
    if (!connection) return;
    const id = ++historyRevision.current;
    stepsRevision.current++;
    setDetails(undefined);
    setDetailTab("history");
    setHistory({ connection, name, jobId });
    try {
      const result = await connectionApi.execute(connection, "msdb", historySql(jobId));
      if (!result.succeeded) throw new Error(result.message);
      if (id === historyRevision.current) setHistory({ connection, name, jobId, rows: result.resultSets[0]?.rows ?? [] });
    } catch (error) {
      if (id === historyRevision.current) setHistory({ connection, name, jobId, error: String(error) });
    }
  }


  async function loadDetails(jobId: string, kind: "steps" | "schedules") {
    if (!connection) return;
    const id = ++stepsRevision.current;
    setDetails({ connection, jobId, kind });
    try {
      const result = await connectionApi.execute(connection, "msdb", kind === "steps" ? stepsSql(jobId) : schedulesSql(jobId));
      if (!result.succeeded) throw new Error(result.message);
      if (id === stepsRevision.current) setDetails({ connection, jobId, kind, rows: result.resultSets[0]?.rows ?? [] });
    } catch (error) {
      if (id === stepsRevision.current) setDetails({ connection, jobId, kind, error: String(error) });
    }
  }

  async function refresh() {
    if (!connection) return;
    const id = ++revision.current;
    historyRevision.current++;
    stepsRevision.current++;
    setDetails(undefined);
    setHistory(undefined);
    setBusy(true);
    setSnapshot(undefined);
    try {
      const result = await connectionApi.execute(connection, "msdb", jobsSql);
      if (id !== revision.current) return;
      if (!result.succeeded) throw new Error(result.message);
      setSnapshot({ connection, rows: result.resultSets[0]?.rows ?? [] });
    } catch (error) {
      if (id === revision.current) setSnapshot({ connection, error: String(error) });
    } finally {
      if (id === revision.current) setBusy(false);
    }
  }

  const current = snapshot?.connection === connection ? snapshot : undefined;
  const currentHistory = history?.connection === connection ? history : undefined;
  const currentDetails = details?.connection === connection && details?.jobId === currentHistory?.jobId ? details : undefined;
  const currentSteps = currentDetails?.kind === "steps" ? currentDetails : undefined;
  const currentSchedules = currentDetails?.kind === "schedules" ? currentDetails : undefined;
  const selectedRow = current?.rows?.find((row) => String(row[0]) === currentHistory?.jobId);
  return <>
    <Button className="shrink-0" disabled={!connection} title="SQL Server Agent" onClick={() => {
      dialog.current?.showModal();
      void refresh();
    }}><CalendarClock className="h-3.5 w-3.5" /> SQL Agent</Button>
    <dialog ref={dialog} aria-labelledby="sql-agent-title" onClose={() => { revision.current++; historyRevision.current++; stepsRevision.current++; setDetails(undefined); setHistory(undefined); setSnapshot(undefined); setBusy(false); }}
      className="w-[56rem] max-w-[95vw] max-h-[90vh] overflow-auto rounded-lg border border-border bg-panel p-4 text-foreground backdrop:bg-black/50">
      <header className="flex flex-wrap items-center gap-3">
        <h2 id="sql-agent-title" className="font-semibold">SQL Server Agent</h2>
        <span className="text-xs text-muted">{connection?.profile.name}</span>
        <Button className="ml-auto" disabled={busy || !connection} onClick={() => void refresh()}>Yenile</Button>
        <Button variant="outline" onClick={() => dialog.current?.close()}>Kapat</Button>
      </header>
      {busy && <p role="status" className="mt-3 text-xs text-muted">İşler okunuyor…</p>}
      {current?.error && <p role="alert" className="mt-3 whitespace-pre-wrap text-sm text-red-500">{current.error}</p>}
      {current?.rows?.length === 0 && <p className="mt-3 text-sm text-muted">Görünür SQL Agent işi yok.</p>}
      {!!current?.rows?.length && <div className="mt-3 max-h-[40vh] overflow-auto rounded border border-border bg-background">
        <table className="w-full text-left text-xs">
          <thead className="sticky top-0 bg-panel"><tr>{["İş", "Etkin", "Son çalışma (sunucu saati)", "Son sonuç"].map((label) =>
            <th key={label} scope="col" className="border-b border-border px-3 py-2">{label}</th>)}</tr></thead>
          <tbody>{current.rows.map(([jobId, name, enabled, date, time, status]) => <tr key={String(jobId)} className="border-b border-border/50 hover:bg-elevated">
            <td className="px-3 py-1.5">
              <button type="button" className="text-primary underline underline-offset-2"
                onClick={() => void loadHistory(String(jobId), String(name))}>{name}</button>
            </td>
            <td className="px-3 py-1.5">{enabled ? "Evet" : "Hayır"}</td>
            <td className="px-3 py-1.5 tabular-nums">{lastRun(date, time)}</td>
            <td className="px-3 py-1.5">{status === null ? "—" : statuses[Number(status)] ?? String(status)}</td>
          </tr>)}</tbody>
        </table>
      </div>}
      {connection && <AgentManagement key={connection.profile.id + ":" + (currentHistory?.jobId ?? "new")} connection={connection}
        job={selectedRow ? { id: String(selectedRow[0]), name: String(selectedRow[1]), enabled: Boolean(selectedRow[2]), description: String(selectedRow[6] ?? "") } : undefined}
        steps={currentSteps?.rows} close={() => dialog.current?.close()} />}
      {currentHistory && <section className="mt-4">
        <h3 className="text-sm font-semibold">{currentHistory.name}</h3>
        <div className="my-2 flex gap-2" role="group" aria-label="İş ayrıntıları">
          <Button variant={detailTab === "history" ? "default" : "outline"} onClick={() => setDetailTab("history")}>Son 50 çalışma</Button>
          <Button variant={detailTab === "steps" ? "default" : "outline"} onClick={() => {
            setDetailTab("steps");
            if (!currentSteps || currentSteps.error) void loadDetails(currentHistory.jobId, "steps");
          }}>İş adımları</Button>
          <Button variant={detailTab === "schedules" ? "default" : "outline"} onClick={() => {
            setDetailTab("schedules");
            if (!currentSchedules || currentSchedules.error) void loadDetails(currentHistory.jobId, "schedules");
          }}>Zamanlamalar</Button>
        </div>
        {detailTab === "history" && <>
        {currentHistory.error && <p role="alert" className="mt-2 text-xs text-red-500">{currentHistory.error}</p>}
        {!currentHistory.error && !currentHistory.rows && <p role="status" className="mt-2 text-xs text-muted">Geçmiş okunuyor…</p>}
        {currentHistory.rows?.length === 0 && <p className="mt-2 text-xs text-muted">Çalışma kaydı bulunamadı.</p>}
        {!!currentHistory.rows?.length && <div className="mt-2 max-h-[28vh] overflow-auto rounded border border-border">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 bg-panel"><tr>{["Çalışma (sunucu saati)", "Sonuç", "Süre", "Mesaj"].map((label) =>
              <th key={label} scope="col" className="p-2">{label}</th>)}</tr></thead>
            <tbody>{currentHistory.rows.map(([id, date, time, status, duration, message]) => {
              const clock = String(duration ?? 0).padStart(6, "0");
              return <tr key={String(id)} className="border-t border-border/50 align-top">
                <td className="whitespace-nowrap p-2 tabular-nums">{lastRun(date, time)}</td>
                <td className="p-2">{status === null ? "—" : statuses[Number(status)] ?? String(status)}</td>
                <td className="p-2 tabular-nums">{clock.slice(0, -4)}:{clock.slice(-4, -2)}:{clock.slice(-2)}</td>
                <td className="whitespace-pre-wrap break-words p-2">{message}</td>
              </tr>;
            })}</tbody>
          </table>
        </div>}
        </>}
        {detailTab === "steps" && <>
          {currentSteps?.error && <p role="alert" className="mt-2 text-xs text-red-500">{currentSteps.error}</p>}
          {!currentSteps?.error && !currentSteps?.rows && <p role="status" className="mt-2 text-xs text-muted">Adımlar okunuyor…</p>}
          {currentSteps?.rows?.length === 0 && <p className="mt-2 text-xs text-muted">İş adımı bulunamadı.</p>}
          {!!currentSteps?.rows?.length && <div className="space-y-2 max-h-[32vh] overflow-auto">
            {currentSteps.rows.map(([id, name, subsystem, database, command, retries, interval]) =>
              <details key={String(id)} className="rounded border border-border p-2 text-xs">
                <summary className="cursor-pointer font-medium">{id}. {name} · {subsystem}{database ? " · " + database : ""}</summary>
                <p className="mt-2 text-muted">Yeniden deneme: {retries} · Aralık: {interval} dk</p>
                <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap bg-background p-2 font-mono">{command}</pre>
              </details>)}
          </div>}
        </>}
        {detailTab === "schedules" && <>
          {currentSchedules?.error && <p role="alert" className="mt-2 text-xs text-red-500">{currentSchedules.error}</p>}
          {!currentSchedules?.error && !currentSchedules?.rows && <p role="status" className="mt-2 text-xs text-muted">Zamanlamalar okunuyor…</p>}
          {currentSchedules?.rows?.length === 0 && <p className="mt-2 text-xs text-muted">Bu işe bağlı zamanlama yok.</p>}
          {!!currentSchedules?.rows?.length && <div className="max-h-[32vh] overflow-auto rounded border border-border">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-panel"><tr>{["Zamanlama", "Etkin", "Tekrar", "Saat / aralık", "Sonraki çalışma"].map((label) =>
                <th key={label} scope="col" className="p-2">{label}</th>)}</tr></thead>
              <tbody>{currentSchedules.rows.map(([id, name, enabled, type, interval, factor, relative, units, period, start, end, nextDate, nextTime]) => {
                const unit = ({ 2: "sn", 4: "dk", 8: "sa" } as Record<number, string>)[Number(units)];
                return <tr key={String(id)} className="border-t border-border/50">
                  <td className="p-2">{name}</td>
                  <td className="p-2">{enabled ? "Evet" : "Hayır"}</td>
                  <td className="p-2">{recurrence(type, interval, factor, relative)}</td>
                  <td className="p-2">{unit ? scheduleTime(start) + " – " + scheduleTime(end) + " / " + period + " " + unit : scheduleTime(start)}</td>
                  <td className="p-2">{enabled ? lastRun(nextDate, nextTime) : "—"}</td>
                </tr>;
              })}</tbody>
            </table>
          </div>}
          <p className="mt-2 text-xs text-muted">Sonraki çalışma sunucu saatidir. SQL Agent bu bilgiyi yaklaşık 20 dakikada bir yeniler.</p>
        </>}
      </section>}
    </dialog>
  </>;
}
