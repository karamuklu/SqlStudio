import { useRef } from "react";
import { FolderOpen, Plus, Save, X } from "lucide-react";
import { useStudioStore } from "../../store/studio-store";
import { readSqlFile } from "../../lib/sql-file";
import { downloadText } from "../../lib/download-text";
import { cn } from "../../lib/cn";
import { QueryFavorites } from "./QueryFavorites";
import { QueryHistory } from "./QueryHistory";
import { QuerySnippets } from "./QuerySnippets";

export function QueryTabs() {
  const tabs = useStudioStore((state) => state.queryTabs);
  const activeTab = useStudioStore((state) => state.activeQueryTab);
  const setActiveTab = useStudioStore((state) => state.setActiveQueryTab);
  const addQueryTab = useStudioStore((state) => state.addQueryTab);
  const closeQueryTab = useStudioStore((state) => state.closeQueryTab);

  const input = useRef<HTMLInputElement>(null);
  const query = tabs.find((tab) => tab.id === activeTab);

  async function openFile(file: File) {
    try {
      const content = await readSqlFile(file);
      const state = useStudioStore.getState();
      state.addQueryTab();
      const id = useStudioStore.getState().activeQueryTab;
      useStudioStore.setState((current) => ({
        queryTabs: current.queryTabs.map((tab) => tab.id === id ? { ...tab, title: file.name, content, dirty: false } : tab),
        statusMessage: "SQL dosyası açıldı.",
      }));
    } catch (error) {
      useStudioStore.setState({ statusMessage: error instanceof Error ? error.message : String(error) });
    }
  }

  return (
    <div className="flex h-9 min-w-0 items-end border-b border-border bg-panel pl-2">
      <div className="flex min-w-0 flex-1 items-end overflow-x-auto">
      {tabs.map((tab) => (
        <div
          key={tab.id}
          onMouseDown={(event) => { if (event.button === 1) event.preventDefault(); }}
          onAuxClick={(event) => {
            if (event.button !== 1) return;
            event.preventDefault();
            closeQueryTab(tab.id);
          }}
          className={cn(
            "group flex h-8 shrink-0 items-center whitespace-nowrap rounded-t-md border border-transparent text-xs text-muted",
            activeTab === tab.id && "border-border border-b-background bg-background text-foreground",
          )}
        >
          <button type="button" onClick={() => setActiveTab(tab.id)} className="h-full px-3">{tab.title}{tab.database && <span className="ml-2 rounded bg-elevated px-1.5 py-0.5 text-[10px] text-accent" title={tab.database}>{tab.database}</span>}</button>
          {tab.dirty && <span className="h-1.5 w-1.5 rounded-full bg-amber-400" title="Kaydedilmemiş değişiklik" />}
          <button type="button" onClick={() => closeQueryTab(tab.id)} className="mx-1 rounded p-1 opacity-60 hover:bg-elevated hover:opacity-100" aria-label={`${tab.title} sekmesini kapat`}><X className="h-3 w-3" /></button>
        </div>
      ))}
      <button type="button" onClick={addQueryTab} className="mb-1 ml-1 shrink-0 rounded p-1.5 text-muted hover:bg-elevated hover:text-foreground" aria-label="Yeni sorgu">
        <Plus className="h-3.5 w-3.5" />
      </button>
      </div>
      <input ref={input} type="file" accept=".sql,text/plain" hidden onChange={(event) => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (file) void openFile(file);
      }} />
      <button type="button" title="SQL dosyası aç" aria-label="SQL dosyası aç" className="h-8 shrink-0 px-2 hover:bg-elevated"
        onClick={() => input.current?.click()}><FolderOpen className="h-3.5 w-3.5" /></button>
      <button type="button" title="Sorgunun SQL kopyasını indir" aria-label="Sorgunun SQL kopyasını indir"
        className="h-8 shrink-0 px-2 hover:bg-elevated disabled:opacity-40" disabled={!query?.content}
        onClick={() => {
          if (query) downloadText(/\.sql$/i.test(query.title) ? query.title : query.title + ".sql", [query.content], "text/plain;charset=utf-8");
        }}><Save className="h-3.5 w-3.5" /></button>
      <QueryHistory />
      <QuerySnippets />
      <QueryFavorites />
    </div>
  );
}
