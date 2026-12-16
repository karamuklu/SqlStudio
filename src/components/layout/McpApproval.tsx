import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Cable } from "lucide-react";
import { useStudioStore } from "../../store/studio-store";
import { Button } from "../ui/button";

interface McpRequest {
  id: string;
  connection: string;
  database: string;
}

export function McpApproval() {
  const [enabled, setEnabled] = useState(false);
  const processing = useRef(false);

  useEffect(() => {
    if (!enabled) return;
    let disposed = false;
    async function poll() {
      if (disposed || processing.current) return;
      processing.current = true;
      try {
        const request = await invoke<McpRequest | null>("mcp_pending");
        if (disposed || !request) return;

        const { activeConnectionRequest, activeDatabase } = useStudioStore.getState();
        const matchesTarget = activeConnectionRequest?.profile.name === request.connection
          && activeDatabase === request.database;
        await invoke("mcp_decide", {
          approval: request,
          allow: matchesTarget,
          connection: matchesTarget ? activeConnectionRequest : null,
          database: activeDatabase,
        });
        if (!disposed) useStudioStore.setState({
          statusMessage: matchesTarget
            ? "MCP sorgusunun yanıtı gönderildi."
            : "MCP isteği çalıştırılmadı. Etkin bağlantı veya veritabanı eşleşmiyor.",
        });
      } catch (error) {
        if (!disposed) useStudioStore.setState({ statusMessage: "MCP: " + String(error) });
      } finally {
        processing.current = false;
      }
    }
    void poll();
    const timer = window.setInterval(() => void poll(), 1000);
    return () => { disposed = true; window.clearInterval(timer); };
  }, [enabled]);

  return <Button className="shrink-0" aria-pressed={enabled}
    title={enabled ? "MCP isteklerini durdur" : "Bu oturumda salt okunur MCP sorgularını etkinleştir"}
    onClick={() => setEnabled(!enabled)}>
    <Cable className={enabled ? "h-3.5 w-3.5 text-accent" : "h-3.5 w-3.5"} /> MCP
  </Button>;
}
