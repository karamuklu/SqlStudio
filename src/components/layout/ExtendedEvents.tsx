import { useRef, useState } from "react";
import { Radio } from "lucide-react";
import { connectionApi } from "../../lib/connection-api";
import { useStudioStore } from "../../store/studio-store";
import type { SqlValue } from "../../types/connections";
import { Button } from "../ui/button";

const eventsSql = `
WITH Buffers AS (
    SELECT s.name AS session_name, TRY_CONVERT(xml, t.target_data) AS events_xml
    FROM sys.dm_xe_sessions AS s
    JOIN sys.dm_xe_session_targets AS t ON t.event_session_address = s.address
    WHERE t.target_name = 'ring_buffer'
)
SELECT TOP (200)
    b.session_name,
    x.event.value('(@timestamp)[1]', 'nvarchar(40)') AS utc_time,
    x.event.value('(@name)[1]', 'nvarchar(128)') AS event_name
FROM Buffers AS b
CROSS APPLY b.events_xml.nodes('/RingBufferTarget/event') AS x(event)
ORDER BY utc_time DESC, b.session_name, event_name
`;

export function ExtendedEvents() {
  const dialog = useRef<HTMLDialogElement>(null);
  const revision = useRef(0);
  const connection = useStudioStore((state) => state.activeConnectionRequest);
  const database = useStudioStore((state) => state.activeDatabase);
  const [snapshot, setSnapshot] = useState<{ connection: typeof connection; database: string; rows?: SqlValue[][]; error?: string }>();
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState("");

  async function refresh() {
    if (!connection || !database) return;
    const id = ++revision.current;
    setBusy(true);
    setSnapshot(undefined);
    try {
      const result = await connectionApi.execute(connection, database, eventsSql);
      if (id !== revision.current) return;
      if (!result.succeeded) throw new Error(result.message);
      setSnapshot({ connection, database, rows: result.resultSets[0]?.rows ?? [] });
    } catch (error) {
      if (id === revision.current) setSnapshot({ connection, database, error: String(error) });
    } finally {
      if (id === revision.current) setBusy(false);
    }
  }

  const current = snapshot?.connection === connection && snapshot?.database === database ? snapshot : undefined;

  const term = search.trim().toLowerCase();
  const visibleRows = current?.rows?.filter(([session, , event]) =>
    String(session).toLowerCase().includes(term) || String(event).toLowerCase().includes(term));

  return <>
    <Button className="shrink-0" disabled={!connection} title="Extended Events" onClick={() => {
      dialog.current?.showModal();
      void refresh();
    }}><Radio className="h-3.5 w-3.5" /> Olaylar</Button>
    <dialog ref={dialog} aria-labelledby="extended-events-title"
      className="w-[52rem] max-w-[95vw] rounded-lg border border-border bg-panel p-4 text-foreground backdrop:bg-black/50"
      onClose={() => { revision.current++; setSnapshot(undefined); setBusy(false); }}>
      <header className="flex flex-wrap items-center gap-3">
        <h2 id="extended-events-title" className="font-semibold">Extended Events</h2>
        <span className="text-xs text-muted">{connection?.profile.name}</span>
        <Button className="ml-auto" disabled={busy || !connection} onClick={() => void refresh()}>Yenile</Button>
        <Button variant="outline" onClick={() => dialog.current?.close()}>Kapat</Button>
      </header>
      <p className="my-3 text-xs text-muted">Etkin ring buffer oturumlarından son 200 olay.</p>
      <input type="search" aria-label="Olayları filtrele" placeholder="Oturum veya olay adı" value={search}
        onChange={(event) => setSearch(event.currentTarget.value)} className="mb-2 w-full rounded border border-border bg-background px-2 py-1 text-xs" />
      {busy && <p role="status" className="text-xs text-muted">Olaylar okunuyor…</p>}
      {current?.error && <p role="alert" className="text-sm text-red-500">{current.error}</p>}
      {current?.rows?.length === 0 && <p className="text-sm text-muted">Görünür olay yok.</p>}
      {!!current?.rows?.length && !visibleRows?.length && <p className="text-sm text-muted">Eşleşen olay yok.</p>}
      {!!visibleRows?.length && <div className="max-h-[55vh] overflow-auto rounded border border-border bg-background">
        <table className="w-full text-left text-xs">
          <thead className="sticky top-0 bg-panel"><tr>
            {["Oturum", "Zaman (UTC)", "Olay"].map((name) => <th key={name} scope="col" className="border-b border-border px-3 py-2">{name}</th>)}
          </tr></thead>
          <tbody>{visibleRows.map((row, index) => <tr key={index} className="border-b border-border/50 hover:bg-elevated">
            {row.map((cell, column) => <td key={column} className="px-3 py-1.5 tabular-nums">{cell ?? "—"}</td>)}
          </tr>)}</tbody>
        </table>
      </div>}
    </dialog>
  </>;
}
