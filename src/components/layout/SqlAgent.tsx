import { useRef, useState } from "react";
import { CalendarClock } from "lucide-react";
import { connectionApi } from "../../lib/connection-api";
import { useStudioStore } from "../../store/studio-store";
import type { SqlValue } from "../../types/connections";
import { Button } from "../ui/button";

const jobsSql = `
SELECT TOP (500) j.name, j.enabled, h.run_date, h.run_time, h.run_status
FROM dbo.sysjobs_view AS j
OUTER APPLY (
    SELECT TOP (1) run_date, run_time, run_status
    FROM dbo.sysjobhistory
    WHERE job_id = j.job_id AND step_id = 0
    ORDER BY instance_id DESC
) AS h
ORDER BY j.name, j.job_id
`;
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

  async function refresh() {
    if (!connection) return;
    const id = ++revision.current;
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
  return <>
    <Button className="shrink-0" disabled={!connection} title="SQL Server Agent" onClick={() => {
      dialog.current?.showModal();
      void refresh();
    }}><CalendarClock className="h-3.5 w-3.5" /> SQL Agent</Button>
    <dialog ref={dialog} aria-labelledby="sql-agent-title" onClose={() => { revision.current++; setSnapshot(undefined); setBusy(false); }}
      className="w-[56rem] max-w-[95vw] rounded-lg border border-border bg-panel p-4 text-foreground backdrop:bg-black/50">
      <header className="flex flex-wrap items-center gap-3">
        <h2 id="sql-agent-title" className="font-semibold">SQL Server Agent</h2>
        <span className="text-xs text-muted">{connection?.profile.name}</span>
        <Button className="ml-auto" disabled={busy || !connection} onClick={() => void refresh()}>Yenile</Button>
        <Button variant="outline" onClick={() => dialog.current?.close()}>Kapat</Button>
      </header>
      {busy && <p role="status" className="mt-3 text-xs text-muted">İşler okunuyor…</p>}
      {current?.error && <p role="alert" className="mt-3 whitespace-pre-wrap text-sm text-red-500">{current.error}</p>}
      {current?.rows?.length === 0 && <p className="mt-3 text-sm text-muted">Görünür SQL Agent işi yok.</p>}
      {!!current?.rows?.length && <div className="mt-3 max-h-[55vh] overflow-auto rounded border border-border bg-background">
        <table className="w-full text-left text-xs">
          <thead className="sticky top-0 bg-panel"><tr>{["İş", "Etkin", "Son çalışma (sunucu saati)", "Son sonuç"].map((label) =>
            <th key={label} scope="col" className="border-b border-border px-3 py-2">{label}</th>)}</tr></thead>
          <tbody>{current.rows.map(([name, enabled, date, time, status]) => <tr key={String(name)} className="border-b border-border/50 hover:bg-elevated">
            <td className="px-3 py-1.5">{name}</td>
            <td className="px-3 py-1.5">{enabled ? "Evet" : "Hayır"}</td>
            <td className="px-3 py-1.5 tabular-nums">{lastRun(date, time)}</td>
            <td className="px-3 py-1.5">{status === null ? "—" : statuses[Number(status)] ?? String(status)}</td>
          </tr>)}</tbody>
        </table>
      </div>}
    </dialog>
  </>;
}
