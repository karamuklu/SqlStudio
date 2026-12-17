import { useRef, useState } from "react";
import { DiffEditor } from "@monaco-editor/react";
import { GitCompare } from "lucide-react";
import { readSqlFile } from "../../lib/sql-file";
import { useStudioStore } from "../../store/studio-store";
import { Button } from "../ui/button";

export function SchemaComparison() {
  const dialog = useRef<HTMLDialogElement>(null);
  const theme = useStudioStore((state) => state.theme);
  const [files, setFiles] = useState<{ source?: { name: string; sql: string }; target?: { name: string; sql: string } }>({});
  const [open, setOpen] = useState(false);
  const [ignoreTrimWhitespace, setIgnoreTrimWhitespace] = useState(false);
  const [error, setError] = useState("");
  const revisions = useRef({ source: 0, target: 0 });

  async function loadFile(side: "source" | "target", file: File) {
    const version = ++revisions.current[side];
    setFiles((current) => ({ ...current, [side]: undefined }));
    setError("");
    try {
      const sql = await readSqlFile(file);
      if (version === revisions.current[side]) setFiles((current) => ({ ...current, [side]: { name: file.name, sql } }));
    } catch (failure) {
      if (version === revisions.current[side]) setError(file.name + " — " + (failure instanceof Error ? failure.message : String(failure)));
    }
  }

  return <>
    <Button className="shrink-0" title="İki SQL şema dosyasını karşılaştır" onClick={() => { dialog.current?.showModal(); setOpen(true); }}>
      <GitCompare className="h-3.5 w-3.5" /> Şema karşılaştır
    </Button>
    <dialog ref={dialog} onClose={() => setOpen(false)} aria-labelledby="schema-compare-title"
      className="w-[72rem] max-w-[95vw] rounded-lg border border-border bg-panel p-4 text-foreground backdrop:bg-black/50">
      <div className="flex items-center justify-between gap-3">
        <h2 id="schema-compare-title" className="font-semibold">SQL şema dosyalarını karşılaştır</h2>
        <Button variant="outline" onClick={() => dialog.current?.close()}>Kapat</Button>
      </div>
      <div className="my-3 grid grid-cols-2 gap-3">
        {(["source", "target"] as const).map((side) => <label key={side} className="min-w-0 space-y-1 text-xs">
          <span className="block truncate">{side === "source" ? "Kaynak" : "Hedef"}{files[side] && " · " + files[side].name}</span>
          <input type="file" accept=".sql,text/plain" className="max-w-full" onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void loadFile(side, file);
          }} />
        </label>)}
      </div>
      <label className="my-2 flex items-center gap-2 text-xs">
        <input type="checkbox" checked={ignoreTrimWhitespace} onChange={(event) => setIgnoreTrimWhitespace(event.currentTarget.checked)} />
        Girinti ve satır sonu boşluklarını yok say
      </label>
      {error && <p role="alert" className="mb-3 text-sm text-red-500">{error}</p>}
      {open && files.source && files.target && <DiffEditor height="65vh" language="sql"
        original={files.source.sql} modified={files.target.sql} theme={theme === "dark" ? "vs-dark" : "vs"}
        options={{ readOnly: true, originalEditable: false, renderSideBySide: true, automaticLayout: true, ignoreTrimWhitespace }} />}
    </dialog>
  </>;
}
