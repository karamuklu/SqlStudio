import { useState } from "react";
import { expandSqlSnippet, readSqlSnippets, saveSqlSnippets, validSnippetTrigger, type SqlSnippet } from "../../lib/sql-snippets";

export function QuerySnippets() {
  const [initial] = useState(() => {
    try { return { items: readSqlSnippets(), error: "" }; }
    catch { return { items: [], error: "Snippet kayıtları okunamadı." }; }
  });
  const [items, setItems] = useState(initial.items);
  const [trigger, setTrigger] = useState("");
  const [sql, setSql] = useState("");
  const [message, setMessage] = useState(initial.error);
  const name = trigger.trim().toLowerCase();

  function save(next: SqlSnippet[]) {
    try {
      saveSqlSnippets(next);
      setItems(next);
      setMessage("Kaydedildi.");
    } catch { setMessage("Snippet kaydedilemedi."); }
  }

  return <details className="relative mb-1 shrink-0">
    <summary className="cursor-pointer list-none rounded px-2 py-1 text-xs hover:bg-elevated">Snippet’ler</summary>
    <form className="absolute right-0 top-full z-30 grid w-96 gap-2 rounded border border-border bg-panel p-3 text-xs shadow-lg"
      onSubmit={(event) => {
        event.preventDefault();
        if (!initial.error && validSnippetTrigger(name) && sql.trim()) {
          save([...items.filter((item) => item.trigger.toLowerCase() !== name), { trigger: name, sql }]);
        }
      }}>
      <div className="max-h-28 overflow-auto">
        {items.map((item) => <button key={item.trigger} type="button" onClick={() => {
          setTrigger(item.trigger);
          setSql(item.sql);
          setMessage("");
        }} className="block w-full rounded px-2 py-1 text-left font-mono hover:bg-elevated">{item.trigger}</button>)}
      </div>
      <input aria-label="Snippet kısayolu" value={trigger} onChange={(event) => setTrigger(event.target.value)}
        placeholder=".seribakiye" className="rounded border border-border bg-background p-2 font-mono" />
      <textarea aria-label="Snippet SQL metni" value={sql} onChange={(event) => setSql(event.target.value)}
        placeholder="SQL metni" rows={6} className="rounded border border-border bg-background p-2 font-mono" />
      <div className="flex items-center gap-2">
        <button type="submit" disabled={Boolean(initial.error) || !validSnippetTrigger(name) || !sql.trim()} className="rounded border border-border px-2 py-1 disabled:opacity-40">Kaydet</button>
        <button type="button" disabled={!expandSqlSnippet(name, items)} onClick={() => {
          save(items.filter((item) => item.trigger.toLowerCase() !== name));
        }} className="rounded border border-border px-2 py-1 disabled:opacity-40">Sil</button>
        <span role="status" className="text-muted">{message}</span>
      </div>
      <p className="text-muted">Editörde kısayolu tek satıra yazıp Enter’a bas.</p>
    </form>
  </details>;
}
