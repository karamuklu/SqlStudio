import { useRef, useState } from "react";
import { Search } from "lucide-react";
import { connectionApi } from "../../lib/connection-api";
import { formatSqlIdentifier } from "../../lib/sql-language";
import { useStudioStore } from "../../store/studio-store";
import type { SqlValue } from "../../types/connections";

export function DefinitionSearch() {
  const dialog = useRef<HTMLDialogElement>(null);
  const generation = useRef(0);
  const connection = useStudioStore((state) => state.activeConnectionRequest);
  const database = useStudioStore((state) => state.activeDatabase);
  const [search, setSearch] = useState("");
  const [rows, setRows] = useState<SqlValue[][]>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function find() {
    const term = search.trim();
    if (!connection || !database || !term) return;
    const id = ++generation.current;
    const literal = "N'" + term.replaceAll("'", "''") + "'";
    setBusy(true);
    setError("");
    setRows(undefined);
    try {
      const result = await connectionApi.execute(connection, database, `
        SELECT TOP (201) s.name, o.name, o.type_desc
        FROM sys.sql_modules m
        JOIN sys.objects o ON o.object_id = m.object_id
        JOIN sys.schemas s ON s.schema_id = o.schema_id
        WHERE o.is_ms_shipped = 0 AND o.type IN ('P','V','TR','FN','IF','TF')
          AND CHARINDEX(${literal}, m.definition) > 0
        ORDER BY s.name, o.name`);
      if (id !== generation.current) return;
      if (!result.succeeded) throw new Error(result.message);
      if (useStudioStore.getState().activeConnectionRequest !== connection || useStudioStore.getState().activeDatabase !== database) {
        setError("Bağlantı veya veritabanı değişti. Aramayı tekrarlayın.");
        return;
      }
      setRows(result.resultSets[0]?.rows ?? []);
    } catch (failure) {
      if (id === generation.current) setError(String(failure));
    } finally {
      if (id === generation.current) setBusy(false);
    }
  }

  return <>
    <button type="button" disabled={!connection} title="SQL tanımlarında ara" aria-label="SQL tanımlarında ara"
      className="rounded p-1 hover:bg-elevated disabled:opacity-40" onClick={() => dialog.current?.showModal()}>
      <Search className="h-3.5 w-3.5" />
    </button>
    <dialog ref={dialog} aria-label="SQL tanımlarında ara"
      className="w-[42rem] max-w-[95vw] rounded-lg border border-border bg-panel p-4 text-foreground backdrop:bg-black/50"
      onClose={() => { generation.current++; setBusy(false); setRows(undefined); setError(""); }}>
      <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); void find(); }}>
        <input autoFocus aria-label="SQL tanımı arama metni" value={search} maxLength={256}
          onChange={(event) => setSearch(event.currentTarget.value)} placeholder="SQL tanımlarında ara"
          className="min-w-0 flex-1 rounded border border-border bg-background px-2 py-1" />
        <button type="submit" disabled={busy || !search.trim()} className="rounded bg-accent px-3 text-white disabled:opacity-40">Ara</button>
        <button type="button" onClick={() => dialog.current?.close()} className="px-2">Kapat</button>
      </form>
      <p className="my-2 text-xs text-muted">{database}{busy && " · Aranıyor…"}</p>
      {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
      {rows?.length === 0 && <p role="status" className="text-sm text-muted">Eşleşme yok.</p>}
      <ul className="max-h-[55vh] overflow-auto">
        {rows?.slice(0, 200).map(([schema, name, kind]) => <li key={JSON.stringify([schema, name])}>
          <button type="button" className="flex w-full justify-between gap-3 rounded px-2 py-1.5 text-left text-xs hover:bg-elevated"
            onClick={() => {
              if (useStudioStore.getState().activeConnectionRequest !== connection || useStudioStore.getState().activeDatabase !== database) {
                setRows(undefined);
                setError("Bağlantı veya veritabanı değişti. Aramayı tekrarlayın.");
                return;
              }
              dialog.current?.close();
              void useStudioStore.getState().openObjectDefinition([schema, name].map((part) => formatSqlIdentifier(String(part))).join("."), database);
            }}>
            <span className="truncate">{schema}.{name}</span><span className="shrink-0 text-muted">{kind}</span>
          </button>
        </li>)}
      </ul>
      {rows && rows.length > 200 && <p className="text-xs text-muted">İlk 200 eşleşme gösteriliyor.</p>}
    </dialog>
  </>;
}
