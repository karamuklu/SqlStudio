import { useRef, useState } from "react";
import { Shield } from "lucide-react";
import { connectionApi } from "../../lib/connection-api";
import { useStudioStore } from "../../store/studio-store";
import type { ConnectionRequest, QueryResultSet } from "../../types/connections";
import { Button } from "../ui/button";

import { securityTabs, securityTarget } from "../../lib/security-catalog";

export function SecurityExplorer() {
  const dialog = useRef<HTMLDialogElement>(null);
  const revision = useRef(0);
  const connection = useStudioStore((state) => state.activeConnectionRequest);
  const database = useStudioStore((state) => state.activeDatabase);
  const [tab, setTab] = useState(0);
  const [search, setSearch] = useState("");
  const [snapshot, setSnapshot] = useState<{ connection: ConnectionRequest; database: string; tab: number; result?: QueryResultSet; error?: string }>();

  async function load(index: number) {
    if (!connection) return;
    const source = securityTarget(index, database);
    const target = source.database;
    const id = ++revision.current;
    const context = { connection, database: target, tab: index };
    setTab(index);
    setSearch("");
    setSnapshot(context);
    try {
      const result = await connectionApi.execute(connection, target, source.sql);
      if (!result.succeeded || !result.resultSets[0]) throw new Error(result.message || "Güvenlik kataloğu okunamadı.");
      if (id === revision.current) setSnapshot({ ...context, result: result.resultSets[0] });
    } catch (error) {
      if (id === revision.current) setSnapshot({ ...context, error: String(error) });
    }
  }

  const target = securityTarget(tab, database).database;
  const current = snapshot?.connection === connection && snapshot.database === target && snapshot.tab === tab ? snapshot : undefined;
  const result = current?.result;
  const rows = result?.rows.filter((row) => row.some((value) => String(value ?? "").toLowerCase().includes(search.trim().toLowerCase()))) ?? [];
  return <li>
    <button type="button" title="Security" disabled={!connection} onClick={() => { dialog.current?.showModal(); void load(0); }}
      className="flex h-6 min-w-max w-full items-center gap-1 pl-[22px] pr-2 text-left hover:bg-elevated disabled:opacity-40">
      <Shield className="h-3.5 w-3.5 shrink-0 text-blue-400" /> Security
    </button>
    <dialog ref={dialog} aria-labelledby="security-title" onClose={() => { revision.current++; setSnapshot(undefined); }}
      className="w-[65rem] max-w-[95vw] max-h-[90vh] overflow-auto rounded-lg border border-border bg-panel p-4 text-foreground backdrop:bg-black/50">
      <header className="flex items-center gap-3">
        <h2 id="security-title" className="text-base font-semibold">Security</h2>
        <span className="text-xs text-muted">{connection?.profile.name} / {target}</span>
        <Button className="ml-auto" disabled={!connection} onClick={() => void load(tab)}>Yenile</Button>
        <Button onClick={() => dialog.current?.close()}>Kapat</Button>
      </header>
      <div className="my-3 flex flex-wrap gap-2">
        {securityTabs.map((item, index) => <Button key={item.label} variant={index === tab ? "default" : "outline"} onClick={() => void load(index)}>{item.label}</Button>)}
      </div>
      {current && !result && !current.error && <p role="status" className="text-xs text-muted">Katalog okunuyor…</p>}
      {current?.error && <p role="alert" className="whitespace-pre-wrap text-sm text-red-500">{current.error}</p>}
      {result && <>
        <div className="mb-2 flex items-center gap-3">
          <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Sonuçlarda ara…" aria-label="Güvenlik kayıtlarında ara"
            className="rounded border border-border bg-background px-2 py-1.5 text-xs" />
          <span className="text-xs text-muted">{rows.length} / {result.rows.length}{result.truncated ? "+" : ""} kayıt</span>
        </div>
        <div className="max-h-[54vh] overflow-auto rounded border border-border">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 bg-elevated"><tr>{result.columns.map((column, index) => <th key={index} className="p-2">{column}</th>)}</tr></thead>
            <tbody>{rows.map((row, index) => <tr key={index} className="border-t border-border/50">{row.map((value, cell) => <td key={cell} className="p-2">{value === null ? "—" : String(value)}</td>)}</tr>)}</tbody>
          </table>
        </div>
        {!rows.length && <p className="mt-2 text-xs text-muted">Kayıt bulunamadı.</p>}
      </>}
      <p className="mt-3 text-xs text-muted">Görünür katalog kayıtları ve açıkça verilmiş izinler. Rol üyelikleri, Windows grup izinleri ve etkin izin hesabı sonucu değiştirebilir.</p>
    </dialog>
  </li>;
}
