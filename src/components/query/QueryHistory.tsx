import { useRef, useState } from "react";
import { DiffEditor } from "@monaco-editor/react";
import { History } from "lucide-react";
import { historyId, readQueryHistory, saveQueryVersion, type QueryVersion } from "../../lib/query-history";
import { useStudioStore } from "../../store/studio-store";
import { Button } from "../ui/button";

export function QueryHistory() {
  const dialog = useRef<HTMLDialogElement>(null);
  const active = useStudioStore((state) => state.queryTabs.find((tab) => tab.id === state.activeQueryTab));
  const theme = useStudioStore((state) => state.theme);
  const [versions, setVersions] = useState<QueryVersion[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [queryId, setQueryId] = useState("");
  const [saveError, setSaveError] = useState(false);
  const [open, setOpen] = useState(false);
  const [ignoreTrimWhitespace, setIgnoreTrimWhitespace] = useState(false);

  const documents = Array.from(new Map(versions.slice().reverse().map((item) => [item.queryId, item])).values()).reverse();
  const entries = versions.filter((item) => item.queryId === queryId);
  const live = active && historyId(active.id) === queryId ? active : undefined;
  const current = live?.content ?? entries[0]?.content ?? "";
  const original = entries.find((version) => version.id === selectedId);

  function chooseDocument(id: string, source = versions) {
    const history = source.filter((item) => item.queryId === id);
    setQueryId(id);
    setSelectedId((history[1] ?? history[0])?.id ?? "");
  }

  function show() {
    setSaveError(active ? !saveQueryVersion(active) : false);
    const history = readQueryHistory();
    setVersions(history);
    const currentId = active && historyId(active.id);
    chooseDocument(currentId && history.some((item) => item.queryId === currentId) ? currentId : history[0]?.queryId ?? "", history);
    setOpen(true);
    dialog.current?.showModal();
  }

  return <>
    <button type="button" className="flex h-8 shrink-0 items-center gap-1 px-2 text-xs hover:bg-elevated" onClick={show}>
      <History className="h-3.5 w-3.5" /> Geçmiş
    </button>
    <dialog ref={dialog} aria-labelledby="query-history-title" onClose={() => setOpen(false)}
      className="w-[72rem] max-w-[95vw] rounded-lg border border-border bg-panel p-4 text-foreground backdrop:bg-black/50">
      <div className="flex flex-wrap items-center gap-3">
        <h2 id="query-history-title" className="font-semibold">Sorgu geçmişi</h2>
        {documents.length > 0 && <label className="flex items-center gap-1 text-xs">Sorgu
          <select className="rounded border border-border bg-background p-1" value={queryId} onChange={(event) => chooseDocument(event.target.value)}>
            {documents.map((item) => <option key={item.queryId} value={item.queryId}>{item.title} · {item.database || "Veritabanı yok"} · {new Date(item.savedAt).toLocaleString("tr-TR")}</option>)}
          </select>
        </label>}
        {entries.length > 0 && <label className="flex items-center gap-1 text-xs">Eski sürüm
          <select className="rounded border border-border bg-background p-1" value={selectedId} onChange={(event) => setSelectedId(event.target.value)}>
            {entries.map((item) => <option key={item.id} value={item.id}>{new Date(item.savedAt).toLocaleString("tr-TR")}</option>)}
          </select>
        </label>}
        <Button variant="outline" className="ml-auto" onClick={() => dialog.current?.close()}>Kapat</Button>
      </div>
      <label className="my-2 flex items-center gap-2 text-xs">
        <input type="checkbox" checked={ignoreTrimWhitespace} onChange={(event) => setIgnoreTrimWhitespace(event.currentTarget.checked)} />
        Girinti ve satır sonu boşluklarını yok say
      </label>
      {saveError && <p role="alert" className="mt-2 text-xs text-red-500">Güncel metin yerel geçmişe kaydedilemedi.</p>}
      {open && original ? <div className="mt-3">
        <div className="mb-1 grid grid-cols-2 px-2 text-xs text-muted"><span>Eski sürüm</span><span>{live ? "Güncel metin" : "Son kaydedilen sürüm"}</span></div>
        <DiffEditor height="65vh" language="sql" original={original.content} modified={current}
          theme={theme === "dark" ? "sqlstudio-dark" : "sqlstudio-light"}
          options={{ readOnly: true, originalEditable: false, automaticLayout: true, renderSideBySide: true, minimap: { enabled: false }, ignoreTrimWhitespace }} />
      </div> : <p className="mt-4 text-sm text-muted">Henüz karşılaştırılacak sorgu sürümü yok.</p>}
    </dialog>
  </>;
}
