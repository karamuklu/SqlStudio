import { useEffect, useState, type ComponentType } from "react";
import {
  Boxes,
  ChevronDown,
  ChevronRight,
  Columns3,
  Database,
  Folder,
  Filter,
  FunctionSquare,
  KeyRound,
  List,
  LoaderCircle,
  MonitorCog,
  RefreshCw,
  Table2,
  View,
  Zap,
} from "lucide-react";
import { objectChildrenKey, useStudioStore } from "../../store/studio-store";
import type { DatabaseObject, DatabaseObjectKind } from "../../types/connections";
import { ObjectDependencies } from "./ObjectDependencies";
import { TableDesigner } from "./TableDesigner";
import { DatabaseFiles } from "./DatabaseFiles";
import { DatabaseIndexActions } from "./DatabaseIndexActions";
import { DefinitionSearch } from "./DefinitionSearch";
import { cn } from "../../lib/cn";

type Icon = ComponentType<{ className?: string }>;

const rootGroups: Array<{ kind: DatabaseObjectKind; label: string; icon: Icon }> = [
  { kind: "table", label: "Tables", icon: Table2 },
  { kind: "view", label: "Views", icon: View },
  { kind: "procedure", label: "Stored Procedures", icon: Boxes },
  { kind: "function", label: "Functions", icon: FunctionSquare },
];

const tableGroups: Array<{ kind: DatabaseObjectKind; label: string; icon: Icon }> = [
  { kind: "column", label: "Columns", icon: Columns3 },
  { kind: "key", label: "Keys", icon: KeyRound },
  { kind: "index", label: "Indexes", icon: List },
  { kind: "trigger", label: "Triggers", icon: Zap },
];

function Caret({ open }: { open: boolean }) {
  return open ? <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted" /> : <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted" />;
}

function ObjectLeaf({ item, depth, icon: ItemIcon, onOpen }: { item: DatabaseObject; depth: number; icon: Icon; onOpen?: () => void }) {
  const displayName = item.parentName ? item.name : `${item.schema}.${item.name}`;
  if (onOpen) return <li>
    <button type="button" className="flex h-6 min-w-max w-full items-center gap-1 pr-2 text-left hover:bg-elevated" style={{ paddingLeft: depth * 18 + 4 }}
      title="Double-click to open trigger definition" onDoubleClick={onOpen}
      onKeyDown={(event) => { if (event.key === "Enter") onOpen(); }}>
      <span className="w-3.5 shrink-0" /><ItemIcon className="h-3.5 w-3.5 shrink-0 text-blue-400" />
      <span>{displayName}</span>{item.detail && <span className="ml-1 text-[10px] text-muted">{item.detail}</span>}
    </button>
  </li>;
  return <li className="flex h-6 min-w-max items-center gap-1 pr-2" style={{ paddingLeft: depth * 18 + 4 }} title={item.detail ? `${item.schema}.${item.name} — ${item.detail}` : `${item.schema}.${item.name}`}>
    <span className="w-3.5 shrink-0" /><ItemIcon className="h-3.5 w-3.5 shrink-0 text-blue-400" />
    <span className="truncate">{displayName}</span>{item.detail && <span className="ml-1 text-[10px] text-muted">{item.detail}</span>}
  </li>;
}

function DetailGroup({ label, icon: GroupIcon, items, depth, database }: { label: string; icon: Icon; items: DatabaseObject[]; depth: number; database?: string }) {
  const [open, setOpen] = useState(false);
  const openDefinition = useStudioStore((state) => state.openObjectDefinition);
  return <li>
    <button type="button" onClick={() => setOpen((value) => !value)} className="flex h-6 min-w-max w-full items-center gap-1 pr-2 text-left hover:bg-elevated" style={{ paddingLeft: depth * 18 + 4 }}>
      <Caret open={open} /><GroupIcon className="h-3.5 w-3.5 shrink-0 text-blue-400" /><span>{label}</span><span className="text-muted">({items.length})</span>
    </button>
    {open && <ul>{items.map((item) => <ObjectLeaf key={`${item.kind}-${item.schema}-${item.parentName}-${item.name}`} item={item} depth={depth + 1} icon={GroupIcon}
      onOpen={item.kind === "trigger" && database ? () => {
        const identifier = [item.schema, item.name].map((part) => "[" + part.replaceAll("]", "]]") + "]").join(".");
        void openDefinition(identifier, database);
      } : undefined} />)}</ul>}
  </li>;
}

function TableNode({ database, table, depth }: { database: string; table: DatabaseObject; depth: number }) {
  const [open, setOpen] = useState(false);
  const key = objectChildrenKey(database, table.schema, table.name);
  const children = useStudioStore((state) => state.objectChildren[key]);
  const loading = useStudioStore((state) => state.explorerLoadingObjects.includes(key));
  const error = useStudioStore((state) => state.explorerErrors[key]);
  const loadChildren = useStudioStore((state) => state.loadObjectChildren);
  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next) void loadChildren(database, table.schema, table.name);
  };
  return <li>
    <div className="flex min-w-max items-center">
    <button type="button" onClick={toggle} className="flex h-6 min-w-max flex-1 items-center gap-1 pr-2 text-left hover:bg-elevated" style={{ paddingLeft: depth * 18 + 4 }}>
      <Caret open={open} /><Table2 className="h-3.5 w-3.5 shrink-0 text-blue-400" /><span>{table.schema}.{table.name}</span>{loading && <LoaderCircle className="ml-1 h-3 w-3 animate-spin text-muted" />}
    </button>
    <TableDesigner database={database} table={table} />
    </div>
    {open && (error ? <button type="button" onClick={() => void loadChildren(database, table.schema, table.name, true)} className="h-6 pl-16 text-[11px] text-red-400">Failed to load · Retry</button> : children ? <ul>{tableGroups.map((group) => <DetailGroup key={group.kind} database={database} label={group.label} icon={group.icon} items={children.filter((item) => item.kind === group.kind)} depth={depth + 1} />)}</ul> : <div className="h-6 pl-16 text-[11px] leading-6 text-muted">Loading details…</div>)}
  </li>;
}

function ViewNode({ database, view, depth }: { database: string; view: DatabaseObject; depth: number }) {
  const [open, setOpen] = useState(false);
  const key = objectChildrenKey(database, view.schema, view.name);
  const children = useStudioStore((state) => state.objectChildren[key]);
  const loading = useStudioStore((state) => state.explorerLoadingObjects.includes(key));
  const error = useStudioStore((state) => state.explorerErrors[key]);
  const loadChildren = useStudioStore((state) => state.loadObjectChildren);
  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next) void loadChildren(database, view.schema, view.name);
  };
  return <li>
    <button type="button" onClick={toggle} className="flex h-6 min-w-max w-full items-center gap-1 pr-2 text-left hover:bg-elevated" style={{ paddingLeft: depth * 18 + 4 }}>
      <Caret open={open} /><View className="h-3.5 w-3.5 shrink-0 text-blue-400" /><span>{view.schema}.{view.name}</span>{loading && <LoaderCircle className="ml-1 h-3 w-3 animate-spin text-muted" />}
    </button>
    {open && (error ? <button type="button" onClick={() => void loadChildren(database, view.schema, view.name, true)} className="h-6 pl-16 text-[11px] text-red-400">Failed to load · Retry</button> : children ? <ul><DetailGroup label="Columns" icon={Columns3} items={children.filter((item) => item.kind === "column")} depth={depth + 1} /></ul> : <div className="h-6 pl-16 text-[11px] leading-6 text-muted">Loading details…</div>)}
  </li>;
}

function RootGroup({ database, group, objects, depth }: { database: string; group: (typeof rootGroups)[number]; objects: DatabaseObject[]; depth: number }) {
  const [open, setOpen] = useState(false);
  const [objectSearch, setObjectSearch] = useState("");
  const items = objects.filter((item) => item.kind === group.kind);
  const query = objectSearch.trim().toLowerCase();
  const visibleItems = query ? items.filter(({ schema, name }) => `${schema}.${name}`.toLowerCase().includes(query)) : items;
  const GroupIcon = group.icon;
  return <li>
    <button type="button" onClick={() => setOpen((value) => !value)} className="flex h-6 min-w-max w-full items-center gap-1 pr-2 text-left hover:bg-elevated" style={{ paddingLeft: depth * 18 + 4 }}>
      <Caret open={open} /><Folder className="h-3.5 w-3.5 shrink-0 text-blue-400" /><span>{group.label}</span><span className="text-muted">({query ? `${visibleItems.length}/${items.length}` : items.length})</span>
    </button>
    {open && <ul>
      {items.length > 0 && <li className="sticky top-0 z-10 bg-panel py-1 pl-12 pr-2">
        <input type="search" aria-label={`Filter ${group.label.toLowerCase()}`} placeholder="Filter by name…"
          autoFocus value={objectSearch} onChange={(event) => setObjectSearch(event.currentTarget.value)}
          className="w-full min-w-0 rounded border border-border bg-background px-2 py-1 text-[11px]" />
      </li>}
      {query && !visibleItems.length && <li className="py-1 pl-12 text-muted" role="status">No matching objects</li>}
      {visibleItems.map((item) => group.kind === "table"
      ? <TableNode key={`${item.schema}-${item.name}`} database={database} table={item} depth={depth + 1} />
      : group.kind === "view"
        ? <ViewNode key={`${item.schema}-${item.name}`} database={database} view={item} depth={depth + 1} />
        : <ObjectLeaf key={`${item.kind}-${item.schema}-${item.name}`} item={item} depth={depth + 1} icon={GroupIcon} />)}</ul>}
  </li>;
}

function DatabaseNode({ database, active }: { database: string; active: boolean }) {
  const [open, setOpen] = useState(active);
  const objects = useStudioStore((state) => state.databaseObjects[database]);
  const loading = useStudioStore((state) => state.explorerLoadingDatabases.includes(database));
  const error = useStudioStore((state) => state.explorerErrors[database]);
  const loadObjects = useStudioStore((state) => state.loadDatabaseObjects);
  useEffect(() => {
    if (active) {
      setOpen(true);
      void loadObjects(database);
    }
  }, [active, database, loadObjects]);
  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next) void loadObjects(database);
  };
  return <li>
    <div className="sticky left-0 flex h-6 min-w-0 items-center hover:bg-elevated">
    <button type="button" onClick={toggle} aria-expanded={open} title={database} className={cn("flex h-full min-w-0 flex-1 items-center gap-1 pl-9 pr-1 text-left", active && "font-semibold text-accent")}>
      <Caret open={open} /><Database className="h-3.5 w-3.5 shrink-0 text-blue-400" /><span className="truncate">{database}</span>{loading && <LoaderCircle className="ml-1 h-3 w-3 animate-spin text-muted" />}
    </button>
    <DatabaseIndexActions database={database} />
    </div>
    {open && <ul>{error ? <li><button type="button" onClick={() => void loadObjects(database, true)} title={error} className="h-6 pl-[76px] text-[11px] text-red-400">Failed to load · Retry</button></li> : objects ? rootGroups.map((group) => <RootGroup key={group.kind} database={database} group={group} objects={objects} depth={3} />) : <li className="h-6 pl-[76px] text-[11px] leading-6 text-muted">Loading objects…</li>}</ul>}
  </li>;
}

export function ObjectExplorer() {
  const profileId = useStudioStore((state) => state.activeConnectionRequest?.profile.id);
  return <ConnectionExplorer key={profileId ?? "disconnected"} />;
}

function ConnectionExplorer() {
  const connectionName = useStudioStore((state) => state.activeConnectionName);
  const activeDatabase = useStudioStore((state) => state.activeDatabase);
  const databases = useStudioStore((state) => state.availableDatabases);
  const request = useStudioStore((state) => state.activeConnectionRequest);
  const loading = useStudioStore((state) => state.explorerLoadingDatabases.length > 0);
  const refresh = useStudioStore((state) => state.refreshExplorer);
  const [refreshMenu, setRefreshMenu] = useState<{ x: number; y: number } | null>(null);
  const [serverOpen, setServerOpen] = useState(true);
  const [databasesOpen, setDatabasesOpen] = useState(true);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [storageError, setStorageError] = useState(false);
  const selection = useStudioStore((state) => state.visibleDatabaseSelection);
  const setSelection = useStudioStore((state) => state.setVisibleDatabaseSelection);
  const visibleDatabases = selection === null ? databases : databases.filter((name) => selection.includes(name));
  const matchingDatabases = databases.filter((name) => name.toLowerCase().includes(search.trim().toLowerCase()));

  function saveSelection(next: string[] | null) {
    setStorageError(!setSelection(next));
  }

  return <aside className="flex min-h-0 flex-col overflow-hidden bg-panel" onContextMenu={(event) => {
    if (!request || loading || (event.target instanceof Element && event.target.closest("dialog"))) return;
    setRefreshMenu({ x: Math.max(0, Math.min(event.clientX, window.innerWidth - 176)), y: Math.max(0, Math.min(event.clientY, window.innerHeight - 40)) });
  }}>
    {refreshMenu && <button type="button" autoFocus
      style={{ left: refreshMenu.x, top: refreshMenu.y }}
      className="fixed z-50 flex w-44 items-center gap-2 rounded-md border border-border bg-panel px-3 py-2 text-left text-xs text-foreground shadow-lg hover:bg-elevated"
      onBlur={() => setRefreshMenu(null)}
      onKeyDown={(event) => { if (event.key === "Escape") setRefreshMenu(null); }}
      onClick={() => { setRefreshMenu(null); void refresh(); }}>
      <RefreshCw className="h-3.5 w-3.5" /> Nesneleri yenile
    </button>}
    <div className="flex h-9 shrink-0 items-center border-b border-border px-2 text-[11px] font-semibold uppercase tracking-wide text-muted">
      Object Explorer
      <button type="button" disabled={!request} aria-label="Görünür veritabanlarını seç" title="Görünür veritabanlarını seç" aria-expanded={pickerOpen}
        onClick={() => setPickerOpen((open) => !open)} className={cn("ml-auto rounded p-1 hover:bg-elevated disabled:opacity-40", (pickerOpen || selection !== null) && "text-accent")}>
        <Filter className="h-3.5 w-3.5" />
      </button>
      <button type="button" disabled={!request || loading} title="Veritabanı nesnelerini yenile" aria-label="Veritabanı nesnelerini yenile" onClick={() => void refresh()} className="rounded p-1 hover:bg-elevated disabled:opacity-40"><RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} /></button>
      <DefinitionSearch />
      <ObjectDependencies />
      <TableDesigner database={activeDatabase} />
      <DatabaseFiles />
    </div>
    {request && pickerOpen && <div className="shrink-0 border-b border-border p-2 text-xs">
      <input aria-label="Veritabanı ara" placeholder="Veritabanı ara…" value={search} onChange={(event) => setSearch(event.target.value)}
        className="w-full rounded border border-border bg-background px-2 py-1" />
      <label className="my-1 flex items-center gap-2">
        <input type="checkbox" checked={selection === null} onChange={(event) => saveSelection(event.target.checked ? null : [])} />
        Tüm veritabanları
      </label>
      <div className="max-h-48 overflow-auto">
        {matchingDatabases.map((database) => <label key={database} className="flex items-center gap-2 py-0.5">
          <input type="checkbox" checked={selection === null || selection.includes(database)} onChange={(event) => {
            const current = selection ?? databases;
            saveSelection(event.target.checked ? [...current, database] : current.filter((name) => name !== database));
          }} />
          <span className="truncate" title={database}>{database}</span>
        </label>)}
        {!matchingDatabases.length && <p className="text-muted">Eşleşen veritabanı yok.</p>}
      </div>
      {storageError && <p role="status" className="text-red-400">Seçim bu oturumda geçerli. Kaydedilemedi.</p>}
    </div>}
    <div className="min-h-0 flex-1 overflow-auto py-1 text-[12px]">
      {!request ? <button type="button" onClick={() => useStudioStore.getState().openConnectionManager()} className="m-2 rounded border border-border px-3 py-2 text-left text-muted hover:bg-elevated">Click to select a connection</button> : <ul>
        <li>
          <button type="button" onClick={() => setServerOpen((value) => !value)} className="flex h-6 min-w-max w-full items-center gap-1 bg-elevated px-1 text-left font-semibold"><Caret open={serverOpen} /><MonitorCog className="h-3.5 w-3.5 shrink-0 text-blue-400" /><span>{connectionName}</span></button>
          {serverOpen && <ul><li>
            <button type="button" onClick={() => setDatabasesOpen((value) => !value)} className="flex h-6 min-w-max w-full items-center gap-1 pl-[22px] pr-2 text-left hover:bg-elevated"><Caret open={databasesOpen} /><Folder className="h-3.5 w-3.5 shrink-0 text-blue-400" /><span>Databases</span><span className="text-muted">({selection === null ? databases.length : `${visibleDatabases.length}/${databases.length}`})</span></button>
            {databasesOpen && <ul>{visibleDatabases.map((database) => <DatabaseNode key={database} database={database} active={database === activeDatabase} />)}
              {!visibleDatabases.length && <li className="py-1 pl-9 text-muted"><button type="button" onClick={() => setPickerOpen(true)}>Veritabanı seç</button></li>}
            </ul>}
          </li></ul>}
        </li>
      </ul>}
    </div>
    <div className="h-3 shrink-0 border-t border-border bg-elevated" />
  </aside>;
}
