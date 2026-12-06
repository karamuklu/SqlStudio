import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Cable } from "lucide-react";
import { useStudioStore } from "../../store/studio-store";
import { Button } from "../ui/button";

interface Approval {
  id: string;
  connection: string;
  database: string;
  reason: string;
  sql: string;
  createdAt: number;
}

export function McpApproval() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [enabled, setEnabled] = useState(false);
  const [approval, setApproval] = useState<Approval>();
  const [busy, setBusy] = useState(false);
  const active = useStudioStore((state) => state.activeConnectionRequest);
  const database = useStudioStore((state) => state.activeDatabase);
  const targetMatches = active?.profile.name === approval?.connection && database === approval?.database;

  useEffect(() => {
    if (!enabled || approval || busy) return;
    let disposed = false;
    let polling = false;
    async function poll() {
      if (polling) return;
      polling = true;
      try {
        const next = await invoke<Approval | null>("mcp_pending");
        if (next && !disposed) setApproval(next);
      } catch (error) {
        if (!disposed) {
          setEnabled(false);
          useStudioStore.setState({ statusMessage: "MCP açılamadı: " + String(error) });
        }
      } finally {
        polling = false;
      }
    }
    void poll();
    const timer = window.setInterval(() => void poll(), 1000);
    return () => { disposed = true; window.clearInterval(timer); };
  }, [enabled, approval, busy]);

  useEffect(() => {
    if (approval) {
      if (!dialog.current?.open) dialog.current?.showModal();
    } else {
      dialog.current?.close();
    }
  }, [approval]);

  useEffect(() => {
    if (!approval || busy) return;
    const timer = window.setTimeout(() => {
      setApproval(undefined);
      useStudioStore.setState({ statusMessage: "MCP onay süresi doldu." });
    }, Math.max(0, approval.createdAt + 75_000 - Date.now()));
    return () => window.clearTimeout(timer);
  }, [approval, busy]);

  async function decide(allow: boolean) {
    if (!approval || busy || (allow && !targetMatches)) return;
    setBusy(true);
    try {
      await invoke("mcp_decide", { approval, allow, connection: allow ? active : null, database });
      useStudioStore.setState({ statusMessage: allow ? "MCP sorgusunun yanıtı gönderildi." : "MCP sorgusu reddedildi." });
    } catch (error) {
      useStudioStore.setState({ statusMessage: String(error) });
    } finally {
      setApproval(undefined);
      setBusy(false);
    }
  }

  return <>
    <Button className="shrink-0" aria-pressed={enabled}
      title={enabled ? "MCP isteklerini durdur" : "Bu oturumda MCP sorgu isteklerine izin ver"}
      onClick={() => setEnabled(!enabled)}>
      <Cable className={enabled ? "h-3.5 w-3.5 text-accent" : "h-3.5 w-3.5"} /> MCP
    </Button>
    <dialog ref={dialog} aria-labelledby="mcp-approval-title"
      className="w-[40rem] max-w-[95vw] rounded-lg border border-border bg-panel p-5 text-foreground backdrop:bg-black/50"
      onCancel={(event) => { event.preventDefault(); void decide(false); }}>
      {approval && <div className="space-y-3">
        <h2 id="mcp-approval-title" className="font-semibold">MCP sorgu onayı</h2>
        <p className="text-sm"><strong>{approval.connection}</strong> · {approval.database}</p>
        <p className="whitespace-pre-wrap break-words text-sm text-muted">{approval.reason}</p>
        <pre tabIndex={0} className="max-h-[40vh] overflow-auto whitespace-pre-wrap break-words rounded border border-border bg-background p-3 text-xs">{approval.sql}</pre>
        <p className="text-xs text-muted">{targetMatches
          ? "Onayladığında sonuç isteği gönderen MCP istemcisine döner. En fazla 200 satır."
          : "Etkin bağlantı veya veritabanı eşleşmiyor. İsteği reddedip doğru hedefi seç."}</p>
        <div className="flex justify-end gap-2">
          <Button autoFocus variant="outline" disabled={busy} onClick={() => void decide(false)}>Reddet</Button>
          <Button variant="default" disabled={busy || !targetMatches} onClick={() => void decide(true)}>{busy ? "Bekleniyor…" : "Onayla ve çalıştır"}</Button>
        </div>
      </div>}
    </dialog>
  </>;
}
