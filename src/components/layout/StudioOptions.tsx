import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Settings } from "lucide-react";
import { Button } from "../ui/button";
import { useStudioStore } from "../../store/studio-store";
import { exportSchema, safeDumpSegment, schemaFolders, uploadSchema, type SchemaFile } from "../../lib/schema-export";

export function StudioOptions() {
  const dialog = useRef<HTMLDialogElement>(null);
  const fontSize = useStudioStore((state) => state.gridFontSize);
  const setFontSize = useStudioStore((state) => state.setGridFontSize);
  const autoNolock = useStudioStore((state) => state.autoNolock);
  const setAutoNolock = useStudioStore((state) => state.setAutoNolock);
  const minimapMode = useStudioStore((state) => state.minimapMode);
  const setMinimapMode = useStudioStore((state) => state.setMinimapMode);
  const request = useStudioStore((state) => state.activeConnectionRequest);
  const database = useStudioStore((state) => state.activeDatabase);
  const databases = useStudioStore((state) => state.availableDatabases);
  const visibleSelection = useStudioStore((state) => state.visibleDatabaseSelection);
  const dumpDatabases = visibleSelection === null ? databases : databases.filter((name) => visibleSelection.includes(name));
  const [dumpDatabase, setDumpDatabase] = useState(database);
  const [root, setRoot] = useState(() => localStorage.getItem("sqlstudio:dump-root") ?? "");
  const [filter, setFilter] = useState("");
  const [missingOnly, setMissingOnly] = useState(false);
  const [savedFolder, setSavedFolder] = useState("");
  const [repository, setRepository] = useState("");
  const [token, setToken] = useState("");
  const [snapshot, setSnapshot] = useState<Awaited<ReturnType<typeof exportSchema>>>();
  const [status, setStatus] = useState("");
  const [preview, setPreview] = useState<SchemaFile>();
  const [savedPath, setSavedPath] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    function openSchemaExport(event: Event) {
      if (!(event instanceof CustomEvent) || typeof event.detail !== "string" || dialog.current?.open) return;
      setDumpDatabase(event.detail);
      dialog.current?.showModal();
      dialog.current?.querySelector("[data-schema-export]")?.scrollIntoView({ block: "start" });
    }
    window.addEventListener("sqlstudio:open-schema-export", openSchemaExport);
    return () => window.removeEventListener("sqlstudio:open-schema-export", openSchemaExport);
  }, []);

  async function run(operation: () => Promise<void>) {
    setBusy(true);
    setStatus("");
    try {
      await operation();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  function download() {
    if (!snapshot) return;
    void run(async () => {
      const path = await invoke<string>("save_schema_dump", { filename: snapshot.filename, sql: snapshot.sql });
      setSavedPath(path);
      setSavedFolder("");
      setStatus("SQL dosyası kaydedildi.");
    });
  }

  return <>
    <Button className="shrink-0" onClick={() => { setDumpDatabase(database); dialog.current?.showModal(); }}><Settings className="h-3.5 w-3.5" /> Seçenekler</Button>
    <dialog ref={dialog} aria-labelledby="studio-options-title"
      onCancel={(event) => { if (busy) event.preventDefault(); }}
      onClose={() => { setToken(""); setSnapshot(undefined); setPreview(undefined); setSavedPath(""); setSavedFolder(""); setFilter(""); setMissingOnly(false); setStatus(""); }}
      className="w-[58rem] max-w-[95vw] max-h-[90vh] overflow-auto rounded-lg border border-border bg-panel p-5 text-foreground backdrop:bg-black/50">
      <div className="flex items-center justify-between gap-4">
        <h2 id="studio-options-title" className="text-base font-semibold">Seçenekler</h2>
        <Button disabled={busy} onClick={() => dialog.current?.close()}>Kapat</Button>
      </div>
      <div className="mt-4 flex items-center gap-3">
        <label htmlFor="grid-font-size" className="text-sm">Grid yazı boyutu</label>
        <input id="grid-font-size" type="range" min={9} max={24} value={fontSize} onChange={(event) => setFontSize(event.currentTarget.valueAsNumber)} />
        <output htmlFor="grid-font-size" className="text-sm">{fontSize} px</output>
      </div>
      <label className="mt-3 flex items-center gap-3 text-sm">
        Kod haritası
        <select className="rounded border border-border bg-background px-2 py-1" value={minimapMode}
          onChange={(event) => {
            const mode = event.target.value;
            if (mode === "auto" || mode === "always" || mode === "off") setMinimapMode(mode);
          }}>
          <option value="auto">Otomatik</option>
          <option value="always">Her zaman göster</option>
          <option value="off">Kapalı</option>
        </select>
      </label>
      <label className="mt-3 flex items-center gap-2 text-sm">
        <input type="checkbox" checked={autoNolock} onChange={(event) => setAutoNolock(event.currentTarget.checked)} />
        Otomatik tablo alias’larına WITH (NOLOCK) ekle
      </label>
      <section data-schema-export className="mt-5 space-y-3 border-t border-border pt-4">
        <h3 className="text-sm font-semibold">Veritabanı şemasını dışa aktar</h3>
        <p className="text-xs text-muted">{request ? request.profile.name + " · Tablolar, view’lar, prosedürler, fonksiyonlar ve trigger’lar. Tablo verisi içermez." : "Önce bir SQL Server bağlantısı seçin."}</p>
        <div className="grid grid-cols-[1fr_2fr] gap-3 text-xs">
          <label>Dump alınacak veritabanı
            <select className="mt-1 w-full rounded border border-border bg-background px-2 py-1.5" disabled={busy || !request} value={dumpDatabase}
              onChange={(event) => { setDumpDatabase(event.target.value); setSnapshot(undefined); setPreview(undefined); setSavedPath(""); setSavedFolder(""); setStatus(""); }}>
              {!dumpDatabases.includes(dumpDatabase) && dumpDatabase && <option>{dumpDatabase}</option>}
              {dumpDatabases.map((name) => <option key={name}>{name}</option>)}
            </select>
          </label>
          <label>Dump ana klasörü
            <input className="mt-1 w-full rounded border border-border bg-background px-2 py-1.5" placeholder="Belgeler / SqlStudio / Dump" value={root} disabled={busy}
              onChange={(event) => { setRoot(event.target.value); localStorage.setItem("sqlstudio:dump-root", event.target.value); }} />
          </label>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" disabled={!request || !dumpDatabase || busy} onClick={() => {
            if (!request) return;
            setSnapshot(undefined);
            setPreview(undefined);
            setSavedPath("");
            setSavedFolder("");
            setFilter("");
            setMissingOnly(false);
            void run(async () => {
              const next = await exportSchema(request, dumpDatabase);
              setSnapshot(next);
              setStatus(next.missing ? `${next.missing} nesnenin tanımı okunamadı. Eksikler dosyada işaretlendi.` : next.filename + " hazır.");
            });
          }}>Şema dosyasını hazırla</Button>
          <Button variant="outline" disabled={!snapshot || busy} onClick={download}>Tek SQL dosyası</Button>
          <Button variant="outline" disabled={!snapshot || busy} onClick={() => {
            if (!snapshot) return;
            void run(async () => {
              const path = await invoke<string>("save_schema_directory", { files: snapshot.files, connection: safeDumpSegment(snapshot.connection, 70), database: safeDumpSegment(snapshot.database, 70), manifest: snapshot.manifest, root: root.trim() || null });
              setSavedFolder(path);
              setSavedPath(path);
              setStatus("Şema klasörü kaydedildi.");
            });
          }}>Klasörlere kaydet</Button>
        </div>
        {snapshot && <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-xs font-medium">{snapshot.connection} / {snapshot.database} · {snapshot.files.length} SQL dosyası · {snapshot.missing} eksik</p>
            <input aria-label="Dump nesnelerinde ara" placeholder="Nesne ara…" value={filter} onChange={(event) => setFilter(event.target.value)}
              className="ml-auto rounded border border-border bg-background px-2 py-1 text-xs" />
            <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={missingOnly} onChange={(event) => setMissingOnly(event.target.checked)} /> Yalnızca eksikler</label>
          </div>
          <div className="grid min-w-0 grid-cols-[minmax(0,2fr)_minmax(0,3fr)] rounded border border-border">
            <div className="h-64 overflow-auto border-r border-border p-2 text-xs">
              {schemaFolders.map((folder) => {
                const files = snapshot.files.filter((file) => file.folder === folder && (!missingOnly || file.missing) && (file.name + " " + (file.label ?? "")).toLowerCase().includes(filter.toLowerCase()));
                return <details key={folder} open={filter.trim() || missingOnly ? true : undefined}>
                  <summary className="cursor-pointer py-1">{folder} ({files.length})</summary>
                  {files.map((file) => <button key={file.name} type="button"
                    className="block w-full truncate rounded p-1 text-left hover:bg-muted/20"
                    aria-pressed={preview === file} title={file.name} onClick={() => setPreview(file)}>
                    {file.missing ? "⚠ " : ""}{file.name}
                  </button>)}
                </details>;
              })}
            </div>
            <pre aria-label="SQL önizlemesi" className="m-0 h-48 overflow-auto p-2 text-xs">
              {preview?.sql ?? "Önizlemek için bir SQL dosyası seçin."}
            </pre>
          </div>
        </div>}
        {savedPath && <label className="block text-xs">Kaydedilen dosya veya klasörün tam yolu
          <input value={savedPath} readOnly onFocus={(event) => event.currentTarget.select()}
            className="mt-1 block w-full rounded border border-border bg-background px-2 py-1.5 font-mono" />
        </label>}
        {savedFolder && <Button variant="outline" disabled={busy} onClick={() => void run(async () => {
          await invoke("open_schema_directory", { path: savedFolder });
        })}>Klasörü aç</Button>}
        <label className="block text-xs">Özel GitHub deposu
          <input value={repository} disabled={busy} onChange={(event) => setRepository(event.target.value)} placeholder="sahip/depo" className="mt-1 block w-full rounded border border-border bg-background px-2 py-1.5" />
        </label>
        <label className="block text-xs">GitHub erişim anahtarı
          <input type="password" autoComplete="off" value={token} disabled={busy} onChange={(event) => setToken(event.target.value)} className="mt-1 block w-full rounded border border-border bg-background px-2 py-1.5" />
        </label>
        <Button variant="outline" disabled={!snapshot?.files.length || !repository.trim() || !token.trim() || busy} onClick={() => {
          if (!snapshot) return;
          void run(async () => {
            const path = await uploadSchema(repository, token, snapshot.files, snapshot);
            setToken("");
            setStatus("Şema GitHub’a gönderildi. Klasör: " + path);
          });
        }}>GitHub’a gönder</Button>
        <p role="status" className="min-h-4 text-xs text-muted">{busy ? "İşlem sürüyor…" : status}</p>
      </section>
    </dialog>
  </>;
}
