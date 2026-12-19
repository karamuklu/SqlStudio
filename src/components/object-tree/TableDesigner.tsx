import { useEffect, useRef, useState } from "react";
import { TableProperties } from "lucide-react";
import { Button } from "../ui/button";
import { connectionApi } from "../../lib/connection-api";
import { designTypes, integerTypes, sqlIdentifier, sqlLiteral, tableDesignSql, type DesignColumn, type TableBaseline, typeParameters } from "../../lib/management-sql";
import { useStudioStore } from "../../store/studio-store";
import type { ConnectionRequest, DatabaseObject } from "../../types/connections";

const inputClass = "w-full min-w-0 rounded border border-border bg-background px-2 py-1 text-xs";

function newColumn(name = ""): DesignColumn {
  return { id: crypto.randomUUID(), name, type: "int", params: "", nullable: true, identity: false, primary: false };
}

function tableColumnsSql(schema: string, name: string) {
  const table = sqlLiteral(sqlIdentifier(schema) + "." + sqlIdentifier(name));
  return `
SELECT t.object_id, CONVERT(nvarchar(23), t.modify_date, 121), c.column_id, c.name, ty.name,
  c.max_length, c.precision, c.scale, c.is_nullable, c.is_identity, c.is_computed,
  ty.is_user_defined, c.is_sparse, c.is_column_set, c.is_filestream, c.is_rowguidcol,
  CASE WHEN EXISTS (
    SELECT 1 FROM sys.indexes i JOIN sys.index_columns ic ON ic.object_id=i.object_id AND ic.index_id=i.index_id
    WHERE i.object_id=t.object_id AND i.is_primary_key=1 AND ic.column_id=c.column_id AND ic.key_ordinal>0
  ) THEN 1 ELSE 0 END, c.collation_name, dc.definition
FROM sys.tables t
JOIN sys.columns c ON c.object_id=t.object_id
JOIN sys.types ty ON ty.user_type_id=c.user_type_id
LEFT JOIN sys.default_constraints dc ON dc.object_id=c.default_object_id
WHERE t.object_id=OBJECT_ID(${table}, N'U')
ORDER BY c.column_id;
`;
}

// Each native table node opens a designer for that specific database and connection.
// A separate header button opens the same designer for a new table.
export function TableDesigner({ database, table }: { database: string; table?: DatabaseObject }) {
  const request = useStudioStore((state) => state.activeConnectionRequest);
  const [target, setTarget] = useState<{ request: ConnectionRequest; database: string; table?: DatabaseObject }>();
  return <>
    <button type="button" disabled={!request} title={table ? "Design Table" : "New Table"}
      aria-label={table ? "Design Table " + table.schema + "." + table.name : "New Table"}
      className="shrink-0 rounded p-1 text-muted hover:bg-elevated hover:text-accent disabled:opacity-40"
      onClick={() => { if (request) setTarget({ request, database, table }); }}><TableProperties className="h-3.5 w-3.5" /></button>
    {target && <DesignerDialog {...target} close={() => setTarget(undefined)} />}
  </>;
}

function DesignerDialog({ request: target, database, table, close }: {
  request: ConnectionRequest; database: string; table?: DatabaseObject; close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const request = useStudioStore((state) => state.activeConnectionRequest);
  const openScript = useStudioStore((state) => state.openGeneratedScript);
  const [schema, setSchema] = useState(table?.schema ?? "dbo");
  const [name, setName] = useState(table?.name ?? "");
  const [columns, setColumns] = useState<DesignColumn[]>(() => table ? [] : [{ ...newColumn("ID"), identity: true, primary: true, nullable: false }]);
  const [baseline, setBaseline] = useState<TableBaseline>();
  const [loading, setLoading] = useState(Boolean(table));
  const [error, setError] = useState("");
  const [preview, setPreview] = useState("");

  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
    if (!table) return;
    let cancelled = false;
    async function load() {
    try {
      const result = await connectionApi.execute(target, database, tableColumnsSql(table!.schema, table!.name));
      const set = result.resultSets[0];
      if (!result.succeeded || !set || set.truncated || !set.rows.length) throw new Error(result.message || "Tablo kolonları okunamadı.");
      const loaded: DesignColumn[] = set.rows.map((row) => {
        const type = String(row[4]);
        const length = Number(row[5]);
        const params = ["varchar", "char", "varbinary", "binary", "nvarchar", "nchar"].includes(type)
          ? length === -1 ? "max" : String(type.startsWith("n") ? length / 2 : length)
          : ["decimal", "numeric"].includes(type) ? row[6] + "," + row[7]
          : ["datetime2", "datetimeoffset", "time"].includes(type) ? String(row[7])
          : type === "float" ? String(row[6]) : "";
        const locked = Boolean(row[9] || row[10] || row[11] || row[12] || row[13] || row[14] || row[15] || row[16])
          || !(designTypes as readonly string[]).includes(type);
        return { id: String(row[2]), name: String(row[3]), type, params, nullable: Boolean(row[8]), identity: Boolean(row[9]),
          primary: Boolean(row[16]), locked, collation: row[17] == null ? undefined : String(row[17]),
          defaultDefinition: row[18] == null ? undefined : String(row[18]) };
      });
      if (cancelled) return;
      setBaseline({ objectId: Number(set.rows[0][0]), modified: String(set.rows[0][1]), columns: loaded });
      setColumns(loaded.map((column) => ({ ...column })));
    } catch (cause) {
      if (!cancelled) setError(String(cause));
    } finally {
      if (!cancelled) setLoading(false);
    }
    }
    void load();
    return () => { cancelled = true; };
  }, [target, table, database]);

  function update(id: string, updateColumn: Partial<DesignColumn>) {
    setColumns((current) => current.map((column) => column.id === id ? { ...column, ...updateColumn } : column));
    setPreview("");
  }
  const ready = !loading && (!table || Boolean(baseline)) && target === request;
  function prepare() {
    setError(""); setPreview("");
    try { setPreview(tableDesignSql(schema, name, columns, baseline)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
  }
  const wasExisting = (column: DesignColumn) => Boolean(baseline?.columns.some((old) => old.id === column.id));

  return (
    <dialog ref={dialog} aria-labelledby={"table-design-" + (table ? table.schema + "." + table.name : "new")}
      onClose={close}
      className="w-[72rem] max-w-[95vw] max-h-[90vh] overflow-auto rounded-lg border border-border bg-panel p-4 text-foreground normal-case tracking-normal backdrop:bg-black/50">
      <header className="flex items-center gap-3">
        <h2 id={"table-design-" + (table ? table.schema + "." + table.name : "new")} className="text-base font-semibold">Tablo tasarımı</h2>
        <span className="text-xs text-muted">{target?.profile.name} / {database}</span>
        <Button className="ml-auto" onClick={() => dialog.current?.close()}>Kapat</Button>
      </header>
      {loading && <p role="status" className="my-3 text-sm">Kolonlar okunuyor…</p>}
      {error && <p role="alert" className="my-2 text-sm text-red-500">{error}</p>}
      {ready && <>
        <div className="my-3 grid grid-cols-[1fr_3fr] gap-3 text-xs">
          <label>Şema<input className={inputClass} readOnly={Boolean(table)} value={schema} onChange={(event) => { setSchema(event.target.value); setPreview(""); }} /></label>
          <label>Tablo adı<input className={inputClass} readOnly={Boolean(table)} value={name} onChange={(event) => { setName(event.target.value); setPreview(""); }} /></label>
        </div>
        <div className="max-h-[43vh] overflow-auto rounded border border-border">
          <table className="w-full border-collapse text-left text-xs font-normal">
            <thead className="sticky top-0 bg-elevated"><tr>{["Kolon adı", "Veri tipi", "Boyut / precision", "NULL", "IDENTITY", "PK", "Varsayılan / durum", ""].map((label, index) => <th key={index} className="p-2">{label}</th>)}</tr></thead>
            <tbody>{columns.map((column) => {
              const existing = wasExisting(column);
              return <tr key={column.id} className="border-t border-border/50">
                <td className="p-1"><input className={inputClass} aria-label="Kolon adı" value={column.name} readOnly={existing} onChange={(event) => update(column.id, { name: event.target.value })} /></td>
                <td className="p-1"><select className={inputClass} aria-label="Veri tipi" disabled={column.locked} value={column.type} onChange={(event) => {
                  const type = event.target.value;
                  update(column.id, { type, params: typeParameters(type), identity: integerTypes.includes(type) && column.identity });
                }}>
                  {!designTypes.some((type) => type === column.type) && <option>{column.type}</option>}
                  {designTypes.map((type) => <option key={type}>{type}</option>)}
                </select></td>
                <td className="p-1"><input className={inputClass} aria-label="Veri tipi boyutu" value={column.params} disabled={column.locked || !typeParameters(column.type)} onChange={(event) => update(column.id, { params: event.target.value })} /></td>
                <td className="p-2 text-center"><input type="checkbox" aria-label="NULL" checked={column.nullable} disabled={column.locked || column.identity || column.primary} onChange={(event) => update(column.id, { nullable: event.target.checked })} /></td>
                <td className="p-2 text-center"><input type="checkbox" aria-label="IDENTITY" checked={column.identity} disabled={existing || !integerTypes.includes(column.type)} onChange={(event) => update(column.id, { identity: event.target.checked, ...(event.target.checked ? { nullable: false } : {}) })} /></td>
                <td className="p-2 text-center"><input type="checkbox" aria-label="Primary key" checked={column.primary} disabled={Boolean(table)} onChange={(event) => update(column.id, { primary: event.target.checked, ...(event.target.checked ? { nullable: false } : {}) })} /></td>
                <td className="max-w-48 truncate p-2 text-muted" title={column.defaultDefinition}>{column.locked ? "Özel kolon · salt okunur" : column.defaultDefinition ?? "—"}</td>
                <td className="p-1"><Button className="text-red-500" disabled={column.locked} onClick={() => { setColumns((current) => current.filter((item) => item.id !== column.id)); setPreview(""); }}>Kaldır</Button></td>
              </tr>;
            })}</tbody>
          </table>
        </div>
        <div className="my-3 flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => { setColumns((current) => [...current, newColumn()]); setPreview(""); }}>Kolon ekle</Button>
          {baseline && <Button onClick={() => { setColumns(baseline.columns.map((column) => ({ ...column }))); setPreview(""); }}>Değişiklikleri geri al</Button>}
          <Button variant="default" onClick={prepare}>SQL hazırla</Button>
        </div>
        {preview && <section className="space-y-2 rounded border border-border p-3">
          <h3 className="text-sm font-semibold">Değişiklik SQL’i</h3>
          <pre className="max-h-48 overflow-auto whitespace-pre-wrap bg-background p-2 text-xs font-mono">{preview}</pre>
          <p className="text-xs text-muted">SQL editöründe açıp tamamını F5 ile çalıştırabilirsiniz.</p>
          <Button variant="default" onClick={() => {
            if (target && openScript(target, database, schema + "." + name + " design.sql", preview)) dialog.current?.close();
            else setError("Bağlantı değişti. Tasarımı yeniden açın.");
          }}>SQL editöründe aç</Button>
        </section>}
      </>}
    </dialog>
  );
}
