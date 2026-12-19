import { useRef, useState } from "react";
import { Workflow } from "lucide-react";
import { connectionApi } from "../../lib/connection-api";
import { useStudioStore } from "../../store/studio-store";
import type { ConnectionRequest, QueryResultSet } from "../../types/connections";
import { Button } from "../ui/button";

function dependencySql(schema: string, name: string) {
  const qualified = [schema, name].map((part) => "[" + part.replaceAll("]", "]]") + "]").join(".");
  const object = "OBJECT_ID(N'" + qualified.replaceAll("'", "''") + "')";
  return `
SELECT DISTINCT d.referenced_server_name COLLATE DATABASE_DEFAULT AS [Server], d.referenced_database_name COLLATE DATABASE_DEFAULT AS [Database],
  COALESCE(d.referenced_schema_name COLLATE DATABASE_DEFAULT, OBJECT_SCHEMA_NAME(d.referenced_id) COLLATE DATABASE_DEFAULT) AS [Schema],
  d.referenced_entity_name COLLATE DATABASE_DEFAULT AS [Object], d.referenced_class_desc COLLATE DATABASE_DEFAULT AS [Kind],
  CASE WHEN d.referenced_id IS NULL THEN N'Unresolved / external' ELSE N'Resolved' END AS [Status]
FROM sys.sql_expression_dependencies d
WHERE d.referencing_id = ${object}
UNION
SELECT NULL, NULL, OBJECT_SCHEMA_NAME(f.referenced_object_id) COLLATE DATABASE_DEFAULT, OBJECT_NAME(f.referenced_object_id) COLLATE DATABASE_DEFAULT,
  N'FOREIGN KEY', N'Resolved'
FROM sys.foreign_keys f WHERE f.parent_object_id = ${object}
ORDER BY [Server], [Database], [Schema], [Object];

SELECT DISTINCT NULL AS [Server], NULL AS [Database], OBJECT_SCHEMA_NAME(d.referencing_id) COLLATE DATABASE_DEFAULT AS [Schema],
  OBJECT_NAME(d.referencing_id) COLLATE DATABASE_DEFAULT AS [Object], o.type_desc COLLATE DATABASE_DEFAULT AS [Kind], N'Resolved' AS [Status]
FROM sys.sql_expression_dependencies d
JOIN sys.objects o ON o.object_id = d.referencing_id
WHERE d.referenced_id = ${object}
UNION
SELECT NULL, NULL, OBJECT_SCHEMA_NAME(f.parent_object_id) COLLATE DATABASE_DEFAULT, OBJECT_NAME(f.parent_object_id) COLLATE DATABASE_DEFAULT,
  N'FOREIGN KEY', N'Resolved'
FROM sys.foreign_keys f WHERE f.referenced_object_id = ${object}
ORDER BY [Schema], [Object];
`;
}

export function ObjectDependencies() {
  const dialog = useRef<HTMLDialogElement>(null);
  const revision = useRef(0);
  const request = useStudioStore((state) => state.activeConnectionRequest);
  const database = useStudioStore((state) => state.activeDatabase);
  const objects = useStudioStore((state) => state.databaseObjects[state.activeDatabase]);
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState("");
  const [busy, setBusy] = useState(false);
  const [snapshot, setSnapshot] = useState<{ request: ConnectionRequest; database: string; object: string; sets?: QueryResultSet[]; error?: string }>();
  const candidates = (objects ?? []).filter((item) => ["table", "view", "procedure", "function"].includes(item.kind));
  const visible = candidates.filter((item) => (item.schema + "." + item.name).toLowerCase().includes(filter.toLowerCase()));
  const target = candidates.find((item) => JSON.stringify([item.schema, item.name]) === selected);
  const current = snapshot?.request === request && snapshot?.database === database && snapshot?.object === selected ? snapshot : undefined;

  async function load() {
    if (!request || !target) return;
    const id = ++revision.current;
    const context = { request, database, object: selected };
    setBusy(true);
    setSnapshot(undefined);
    try {
      const result = await connectionApi.execute(request, database, dependencySql(target.schema, target.name));
      if (!result.succeeded || result.resultSets.length !== 2) throw new Error(result.message || "Bağımlılık listesi okunamadı.");
      if (id === revision.current) setSnapshot({ ...context, sets: result.resultSets });
    } catch (error) {
      if (id === revision.current) setSnapshot({ ...context, error: String(error) });
    } finally {
      if (id === revision.current) setBusy(false);
    }
  }

  return <>
    <button type="button" disabled={!request} title="Nesne bağımlılıkları" aria-label="Nesne bağımlılıkları"
      className="rounded p-1 hover:bg-elevated disabled:opacity-40" onClick={() => dialog.current?.showModal()}>
      <Workflow className="h-3.5 w-3.5" />
    </button>
    <dialog ref={dialog} aria-labelledby="dependencies-title" onClose={() => {
      revision.current++; setBusy(false); setSnapshot(undefined); setSelected(""); setFilter("");
    }} className="w-[64rem] max-w-[95vw] max-h-[90vh] overflow-auto rounded-lg border border-border bg-panel p-4 text-foreground normal-case tracking-normal backdrop:bg-black/50">
      <header className="flex items-center justify-between">
        <h2 id="dependencies-title" className="text-base font-semibold">Nesne bağımlılıkları · {database}</h2>
        <Button onClick={() => dialog.current?.close()}>Kapat</Button>
      </header>
      <div className="my-3 flex items-center gap-2">
        <input aria-label="Nesne ara" placeholder="Nesne ara…" value={filter} onChange={(event) => setFilter(event.target.value)}
          className="rounded border border-border bg-background px-2 py-1.5 text-sm" />
        <select aria-label="Nesne seç" value={selected} disabled={busy} onChange={(event) => setSelected(event.target.value)}
          className="min-w-0 flex-1 rounded border border-border bg-background px-2 py-1.5 text-sm">
          <option value="">Nesne seçin</option>
          {visible.map((item) => <option key={JSON.stringify([item.schema, item.name])} value={JSON.stringify([item.schema, item.name])}>{item.schema}.{item.name}</option>)}
        </select>
        <Button variant="default" disabled={!target || busy || !request} onClick={() => void load()}>İncele</Button>
      </div>
      {!objects && <p className="text-xs text-muted">Nesne listesini Object Explorer üzerinden yükleyin.</p>}
      {busy && <p role="status" className="text-xs text-muted">Bağımlılıklar okunuyor…</p>}
      {current?.error && <p role="alert" className="text-sm text-red-500">{current.error}</p>}
      {current?.sets?.map((set, index) => <section key={index} className="mt-3">
        <h3 className="mb-1 text-sm font-semibold">{index === 0 ? "Kullandığı nesneler" : "Bu nesneyi kullananlar"} ({set.rows.length}{set.truncated ? "+" : ""})</h3>
        {set.truncated && <p className="text-xs text-amber-600">Sonuç sınırına ulaşıldı.</p>}
        {set.rows.length ? <div className="max-h-[28vh] overflow-auto rounded border border-border">
          <table className="w-full text-left text-xs font-normal">
            <thead className="sticky top-0 bg-elevated"><tr>{set.columns.map((column, columnIndex) => <th key={columnIndex} className="p-2">{column}</th>)}</tr></thead>
            <tbody>{set.rows.map((row, rowIndex) => <tr key={rowIndex} className="border-t border-border/50">{row.map((value, columnIndex) => <td key={columnIndex} className="p-2">{value ?? "—"}</td>)}</tr>)}</tbody>
          </table>
        </div> : <p className="text-xs text-muted">Katalogda kayıt bulunamadı.</p>}
      </section>)}
      <p className="mt-3 text-xs text-muted">Doğrudan katalog bağımlılıkları ve foreign key ilişkileri. Dinamik SQL ve diğer veritabanlarından gelen başvurular katalogda eksik olabilir.</p>
    </dialog>
  </>;
}
