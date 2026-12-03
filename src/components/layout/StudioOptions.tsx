import { useRef, useState } from "react";
import { Settings } from "lucide-react";
import { Button } from "../ui/button";
import { useStudioStore } from "../../store/studio-store";
import { exportSchema, uploadSchema } from "../../lib/schema-export";

export function StudioOptions() {
  const dialog = useRef<HTMLDialogElement>(null);
  const fontSize = useStudioStore((state) => state.gridFontSize);
  const setFontSize = useStudioStore((state) => state.setGridFontSize);
  const request = useStudioStore((state) => state.activeConnectionRequest);
  const database = useStudioStore((state) => state.activeDatabase);
  const [repository, setRepository] = useState("");
  const [token, setToken] = useState("");
  const [snapshot, setSnapshot] = useState<Awaited<ReturnType<typeof exportSchema>>>();
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);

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
    const url = URL.createObjectURL(new Blob([snapshot.sql], { type: "text/plain;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = snapshot.filename;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return <>
    <Button className="shrink-0" onClick={() => dialog.current?.showModal()}><Settings className="h-3.5 w-3.5" /> Seçenekler</Button>
    <dialog ref={dialog} aria-labelledby="studio-options-title"
      onCancel={(event) => { if (busy) event.preventDefault(); }}
      onClose={() => { setToken(""); setSnapshot(undefined); setStatus(""); }}
      className="w-[34rem] max-w-[95vw] rounded-lg border border-border bg-panel p-5 text-foreground backdrop:bg-black/50">
      <div className="flex items-center justify-between gap-4">
        <h2 id="studio-options-title" className="text-base font-semibold">Seçenekler</h2>
        <Button disabled={busy} onClick={() => dialog.current?.close()}>Kapat</Button>
      </div>
      <div className="mt-4 flex items-center gap-3">
        <label htmlFor="grid-font-size" className="text-sm">Grid yazı boyutu</label>
        <input id="grid-font-size" type="range" min={9} max={24} value={fontSize} onChange={(event) => setFontSize(event.currentTarget.valueAsNumber)} />
        <output htmlFor="grid-font-size" className="text-sm">{fontSize} px</output>
      </div>
      <section className="mt-5 space-y-3 border-t border-border pt-4">
        <h3 className="text-sm font-semibold">Veritabanı şemasını dışa aktar</h3>
        <p className="text-xs text-muted">{request ? database + " · Tablolar, view’lar, prosedürler, fonksiyonlar ve trigger’lar. Tablo verisi içermez." : "Önce bir SQL Server bağlantısı seçin."}</p>
        <div className="flex gap-2">
          <Button variant="outline" disabled={!request || !database || busy} onClick={() => {
            if (!request) return;
            setSnapshot(undefined);
            void run(async () => {
              const next = await exportSchema(request, database);
              setSnapshot(next);
              setStatus(next.missing ? `${next.missing} nesnenin tanımı okunamadı. Eksikler dosyada işaretlendi.` : next.filename + " hazır.");
            });
          }}>Şema dosyasını hazırla</Button>
          <Button variant="outline" disabled={!snapshot || busy} onClick={download}>SQL dosyasını indir</Button>
        </div>
        <label className="block text-xs">Özel GitHub deposu
          <input value={repository} disabled={busy} onChange={(event) => setRepository(event.target.value)} placeholder="sahip/depo" className="mt-1 block w-full rounded border border-border bg-background px-2 py-1.5" />
        </label>
        <label className="block text-xs">GitHub erişim anahtarı
          <input type="password" autoComplete="off" value={token} disabled={busy} onChange={(event) => setToken(event.target.value)} className="mt-1 block w-full rounded border border-border bg-background px-2 py-1.5" />
        </label>
        <Button variant="outline" disabled={!snapshot || !repository.trim() || !token.trim() || busy} onClick={() => {
          if (!snapshot) return;
          void run(async () => {
            await uploadSchema(repository, token, snapshot.sql, snapshot.filename);
            setToken("");
            setStatus("Şema, özel deponun varsayılan dalına gönderildi.");
          });
        }}>GitHub’a gönder</Button>
        <p role="status" className="min-h-4 text-xs text-muted">{busy ? "İşlem sürüyor…" : status}</p>
      </section>
    </dialog>
  </>;
}
