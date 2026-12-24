import { useMemo, useRef, useState } from "react";
import { FileSearch, Layers, LoaderCircle } from "lucide-react";
import { connectionApi } from "../../lib/connection-api";
import { formatSqlIdentifier } from "../../lib/sql-language";
import { useStudioStore } from "../../store/studio-store";

const indexSql = `
WITH modules AS (
  SELECT s.name AS schema_name, o.name AS object_name, o.type_desc, m.definition,
         SUM(CONVERT(bigint, DATALENGTH(m.definition))) OVER (
           ORDER BY o.object_id ROWS UNBOUNDED PRECEDING
         ) AS total_bytes,
         ROW_NUMBER() OVER (ORDER BY o.object_id) AS row_number
  FROM sys.sql_modules AS m
  JOIN sys.objects AS o ON o.object_id = m.object_id
  JOIN sys.schemas AS s ON s.schema_id = o.schema_id
  WHERE o.is_ms_shipped = 0 AND o.type IN ('P','V','TR','FN','IF','TF')
    AND m.definition IS NOT NULL
)
SELECT schema_name, object_name, type_desc, definition
FROM modules WHERE total_bytes <= 8388608 AND row_number <= 5000
ORDER BY schema_name, object_name;
`;

type Entry = { schema: string; name: string; kind: string; definition?: string };
type Mode = "catalog" | "definitions";

export function DatabaseIndexActions({ database }: { database: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const request = useStudioStore((state) => state.activeConnectionRequest);
  const catalog = useStudioStore((state) => state.databaseObjects[database]);
  const catalogError = useStudioStore((state) => state.explorerErrors[database]);
  const catalogBusy = useStudioStore((state) => state.explorerLoadingDatabases.includes(database));
  const loadCatalog = useStudioStore((state) => state.loadDatabaseObjects);
  const [mode, setMode] = useState<Mode>("catalog");
  const [search, setSearch] = useState("");
  const [definitionSnapshot, setDefinitionSnapshot] = useState<{ request: typeof request; entries: Entry[] }>();
  const definitions = definitionSnapshot?.request === request ? definitionSnapshot?.entries : undefined;
  const [definitionsBusy, setDefinitionsBusy] = useState(false);
  const [definitionsError, setDefinitionsError] = useState("");

  async function loadDefinitions() {
    if (!request || definitionsBusy) return;
    setDefinitionsBusy(true);
    setDefinitionsError("");
    try {
      const result = await connectionApi.execute(request, database, indexSql);
      if (useStudioStore.getState().activeConnectionRequest !== request) return;
      if (!result.succeeded) throw new Error(result.message);
      setDefinitionSnapshot({ request, entries: (result.resultSets[0]?.rows ?? []).map(([schema, name, kind, definition]) => ({
        schema: String(schema), name: String(name), kind: String(kind), definition: String(definition),
      })) });
    } catch (error) {
      if (useStudioStore.getState().activeConnectionRequest === request) setDefinitionsError(String(error));
    } finally {
      setDefinitionsBusy(false);
    }
  }

  function show(next: Mode) {
    setMode(next);
    setSearch("");
    dialog.current?.showModal();
    if (next === "catalog") void loadCatalog(database);
    else if (!definitions) void loadDefinitions();
  }

  const entries = mode === "catalog" ? catalog : definitions;
  const busy = mode === "catalog" ? catalogBusy : definitionsBusy;
  const error = mode === "catalog" ? catalogError : definitionsError;
  const term = search.trim().toLocaleLowerCase("tr");
  const matches = useMemo(() => entries?.filter((entry) =>
    `${entry.schema}.${entry.name} ${entry.kind}`.toLocaleLowerCase("tr").includes(term)
    || ("definition" in entry && typeof entry.definition === "string" && entry.definition.toLocaleLowerCase("tr").includes(term)),
  ), [entries, term]);

  const indicators = [
    { mode: "catalog" as const, icon: Layers, label: "Nesne indeksi", busy: catalogBusy, error: catalogError, ready: !!catalog },
    { mode: "definitions" as const, icon: FileSearch, label: "SQL içerik indeksi", busy: definitionsBusy, error: definitionsError, ready: !!definitions },
  ];

  return <>
    {indicators.map(({ mode: target, icon: Icon, label, busy, error, ready }) => {
      const title = `${database} · ${label} · ${busy ? "Hazırlanıyor" : error ? "Hata" : ready ? "Hazır" : "Hazırlanmadı"}`;
      return <button key={target} type="button" title={title} aria-label={title} disabled={!request} onClick={() => show(target)}
        className={`rounded p-1 hover:bg-elevated disabled:opacity-40 ${busy ? "text-accent" : error ? "text-amber-600" : ready ? "text-emerald-600 dark:text-emerald-400" : "text-muted"}`}>
        {busy ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <Icon className="h-3.5 w-3.5" />}
      </button>;
    })}
    <dialog ref={dialog} aria-label={`${database} veritabanı indeksi`}
      className="w-[42rem] max-w-[94vw] rounded-lg border border-border bg-panel p-4 text-foreground backdrop:bg-black/50">
      <div className="mb-3 flex items-center gap-3">
        <h2 className="font-semibold">{mode === "catalog" ? "Nesne indeksi" : "SQL içerik indeksi"}</h2>
        <span className="min-w-0 flex-1 truncate text-muted">{database}</span>
        <button type="button" disabled={busy} onClick={() => mode === "catalog" ? void loadCatalog(database, true) : void loadDefinitions()}
          className="rounded border border-border px-2 py-1 disabled:opacity-40">Yenile</button>
        <button type="button" onClick={() => dialog.current?.close()} className="rounded border border-border px-2 py-1">Kapat</button>
      </div>
      <input autoFocus type="search" aria-label="İndekste ara" placeholder={mode === "catalog" ? "Nesne adı veya türü ara…" : "SQL içeriğinde ara…"}
        value={search} onChange={(event) => setSearch(event.target.value)} className="w-full rounded border border-border bg-background px-2 py-1" />
      <p role="status" className="my-2 text-muted">{busy ? "İndeks hazırlanıyor…" : `${matches?.length ?? 0} eşleşme / ${entries?.length ?? 0} kayıt`}</p>
      {error && <p role="alert" className="text-red-500">{error}</p>}
      <ul className="max-h-[52vh] overflow-auto">
        {matches?.slice(0, 200).map((entry) => {
          const identifier = [entry.schema, entry.name].map((part) => formatSqlIdentifier(part)).join(".");
          const content = <><span className="min-w-0 truncate">{entry.schema}.{entry.name}</span><span className="shrink-0 text-muted">{entry.kind}</span></>;
          return <li key={JSON.stringify([entry.schema, entry.name, entry.kind])} className="border-b border-border">
            {mode === "definitions" ? <button type="button" className="flex w-full justify-between gap-3 px-2 py-1.5 text-left hover:bg-elevated"
              onClick={() => { dialog.current?.close(); void useStudioStore.getState().openObjectDefinition(identifier, database); }}>{content}</button>
              : <div className="flex justify-between gap-3 px-2 py-1.5">{content}</div>}
          </li>;
        })}
      </ul>
      {matches && matches.length > 200 && <p className="mt-2 text-muted">İlk 200 eşleşme gösteriliyor.</p>}
      {mode === "definitions" && <div className="mt-2 flex items-center justify-between gap-3">
        <p className="text-muted">Oturum içinde en fazla 5.000 okunabilir tanım ve 8 MB SQL içeriği indekslenir.</p>
        <button type="button" className="shrink-0 rounded border border-border px-2 py-1" onClick={() => {
          dialog.current?.close();
          window.dispatchEvent(new CustomEvent("sqlstudio:open-schema-export", { detail: database }));
        }}>Şema dump’ı</button>
      </div>}
    </dialog>
  </>;
}
