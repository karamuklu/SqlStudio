import { useEffect, useRef, useState } from "react";
import { Activity } from "lucide-react";
import { connectionApi } from "../../lib/connection-api";
import { useStudioStore } from "../../store/studio-store";
import type { SqlValue } from "../../types/connections";
import { Button } from "../ui/button";

const activitySql = `
SELECT TOP (200)
    r.session_id, r.request_id, DB_NAME(r.database_id), s.login_name,
    r.status, r.command, r.total_elapsed_time, r.cpu_time, r.logical_reads,
    r.wait_type, NULLIF(r.blocking_session_id, 0)
FROM sys.dm_exec_requests AS r
INNER JOIN sys.dm_exec_sessions AS s ON s.session_id = r.session_id
WHERE s.is_user_process = 1 AND r.session_id <> @@SPID
ORDER BY CASE WHEN r.blocking_session_id <> 0 THEN 0 ELSE 1 END,
    r.total_elapsed_time DESC, r.session_id, r.request_id
`;

const headers = ["Oturum", "İstek", "Veritabanı", "Oturum açan", "Durum", "Komut",
  "Süre (ms)", "CPU (ms)", "Mantıksal okuma", "Bekleme türü", "Bloklayan oturum"];

export function ActivityMonitor() {
  const dialog = useRef<HTMLDialogElement>(null);
  const request = useStudioStore((state) => state.activeConnectionRequest);
  const database = useStudioStore((state) => state.activeDatabase);
  const [open, setOpen] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [automatic, setAutomatic] = useState(false);
  const [busy, setBusy] = useState(false);
  const [snapshot, setSnapshot] = useState<{ request: typeof request; database: string; rows?: SqlValue[][]; error?: string }>();

  useEffect(() => {
    if (!open || !request || !database) return;
    let disposed = false;
    let pending = false;
    async function load() {
      if (pending || disposed || !request) return;
      pending = true;
      setBusy(true);
      try {
        const result = await connectionApi.execute(request, database, activitySql);
        if (disposed) return;
        if (!result.succeeded) throw new Error(result.message);
        setSnapshot({ request, database, rows: result.resultSets[0]?.rows ?? [] });
      } catch (failure) {
        if (!disposed) setSnapshot({ request, database, error: String(failure) });
      } finally {
        pending = false;
        if (!disposed) setBusy(false);
      }
    }
    void load();
    const timer = automatic ? window.setInterval(() => void load(), 5000) : undefined;
    return () => { disposed = true; window.clearInterval(timer); };
  }, [automatic, database, open, refresh, request]);

  const current = snapshot?.request === request && snapshot?.database === database ? snapshot : undefined;

  return <>
    <Button className="shrink-0" disabled={!request} title="Activity Monitor" onClick={() => {
      setSnapshot(undefined);
      dialog.current?.showModal();
      setOpen(true);
    }}><Activity className="h-3.5 w-3.5" /> Etkinlik</Button>
    <dialog ref={dialog} onClose={() => { setOpen(false); setAutomatic(false); }}
      aria-labelledby="activity-monitor-title"
      className="w-[76rem] max-w-[96vw] rounded-lg border border-border bg-panel p-4 text-foreground backdrop:bg-black/50">
      <div className="flex flex-wrap items-center gap-3">
        <h2 id="activity-monitor-title" className="font-semibold">Activity Monitor</h2>
        <span className="text-xs text-muted">{request?.profile.name}</span>
        <label className="ml-auto flex items-center gap-2 text-xs">
          <input type="checkbox" checked={automatic} onChange={(event) => setAutomatic(event.currentTarget.checked)} />
          Her 5 saniyede yenile
        </label>
        <Button disabled={busy || !request} onClick={() => setRefresh((value) => value + 1)}>Yenile</Button>
        <Button variant="outline" onClick={() => dialog.current?.close()}>Kapat</Button>
      </div>
      {busy && <p role="status" className="mt-3 text-xs text-muted">Etkin istekler okunuyor…</p>}
      {current?.error && <p role="alert" className="mt-3 whitespace-pre-wrap text-sm text-red-500">{current.error}</p>}
      {current?.rows && <div className="mt-3 max-h-[60vh] overflow-auto rounded border border-border bg-background">
        <table className="w-full text-left text-xs">
          <thead className="sticky top-0 bg-panel"><tr>{headers.map((label) => <th key={label} scope="col" className="whitespace-nowrap border-b border-border px-2 py-2">{label}</th>)}</tr></thead>
          <tbody>{current.rows.map((row) => <tr key={`${row[0]}:${row[1]}`} className="border-b border-border/50 hover:bg-elevated">
            {headers.map((label, index) => <td key={label} className="whitespace-nowrap px-2 py-1 tabular-nums">{row[index] ?? "—"}</td>)}
          </tr>)}</tbody>
        </table>
        {!current.rows.length && <p className="p-3 text-sm text-muted">Görünür etkin istek yok.</p>}
      </div>}
    </dialog>
  </>;
}
