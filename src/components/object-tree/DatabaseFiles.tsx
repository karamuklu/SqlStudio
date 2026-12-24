import { useEffect, useRef, useState } from "react";
import { HardDrive } from "lucide-react";
import { connectionApi } from "../../lib/connection-api";
import { useStudioStore } from "../../store/studio-store";
import type { SqlValue } from "../../types/connections";
import { Button } from "../ui/button";

const filesSql = `
SELECT name, type_desc, physical_name, CAST(size / 128.0 AS decimal(19,2)),
       CASE WHEN max_size = -1 THEN N'Sınırsız' ELSE CONVERT(nvarchar(40), CAST(max_size / 128.0 AS decimal(19,2))) + N' MB' END,
       CASE WHEN growth = 0 THEN N'Kapalı'
            WHEN is_percent_growth = 1 THEN CONVERT(nvarchar(40), growth) + N'%'
            ELSE CONVERT(nvarchar(40), CAST(growth / 128.0 AS decimal(19,2))) + N' MB' END,
       state_desc
FROM sys.database_files
ORDER BY file_id;
`;

const headers = ["Mantıksal ad", "Tür", "Sunucudaki dosya yolu", "Boyut (MB)", "Üst sınır", "Otomatik büyüme", "Durum"];

export function DatabaseFiles() {
  const dialog = useRef<HTMLDialogElement>(null);
  const request = useStudioStore((state) => state.activeConnectionRequest);
  const database = useStudioStore((state) => state.activeDatabase);
  const [open, setOpen] = useState(false);
  const [revision, setRevision] = useState(0);
  const [snapshot, setSnapshot] = useState<{ request: typeof request; database: string; revision: number; rows?: SqlValue[][]; error?: string }>();
  const current = snapshot?.request === request && snapshot?.database === database && snapshot?.revision === revision ? snapshot : undefined;

  useEffect(() => {
    if (!open || !request || !database) return;
    let disposed = false;
    void connectionApi.execute(request, database, filesSql).then((result) => {
      if (disposed) return;
      setSnapshot(result.succeeded
        ? { request, database, revision, rows: result.resultSets[0]?.rows ?? [] }
        : { request, database, revision, error: result.message });
    }).catch((error: unknown) => {
      if (!disposed) setSnapshot({ request, database, revision, error: String(error) });
    });
    return () => { disposed = true; };
  }, [database, open, request, revision]);

  return <>
    <button type="button" disabled={!request} title="Veritabanı dosyaları" aria-label="Veritabanı dosyaları"
      className="rounded p-1 hover:bg-elevated disabled:opacity-40" onClick={() => {
        setRevision((value) => value + 1);
        dialog.current?.showModal();
        setOpen(true);
      }}><HardDrive className="h-3.5 w-3.5" /></button>
    <dialog ref={dialog} onClose={() => setOpen(false)} aria-labelledby="database-files-title"
      className="w-[68rem] max-w-[94vw] rounded-lg border border-border bg-panel p-4 text-sm font-normal normal-case tracking-normal text-foreground backdrop:bg-black/50">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <h2 id="database-files-title" className="font-semibold">Veritabanı dosyaları</h2>
        <span className="text-xs text-muted">{request?.profile.name} · {database}</span>
        <Button className="ml-auto" disabled={!request || !current} onClick={() => setRevision((value) => value + 1)}>Yenile</Button>
        <Button variant="outline" onClick={() => dialog.current?.close()}>Kapat</Button>
      </div>
      {!request ? <p role="status">Bağlantı seçin.</p> : !current ? <p role="status">Dosya bilgileri okunuyor…</p> :
        current.error ? <p role="alert" className="text-red-500">{current.error}</p> :
          current.rows?.length ? <div className="max-h-[60vh] overflow-auto">
            <table className="w-full whitespace-nowrap text-left text-xs">
              <thead className="bg-elevated"><tr>{headers.map((header) => <th scope="col" key={header} className="px-3 py-2">{header}</th>)}</tr></thead>
              <tbody>{current.rows.map((row, index) => <tr key={index} className="border-b border-border">
                {row.map((value, column) => <td key={column} className="px-3 py-2">{value === null ? "—" : String(value)}</td>)}
              </tr>)}</tbody>
            </table>
          </div> : <p role="status">Dosya bulunamadı.</p>}
    </dialog>
  </>;
}
