import { useEffect, useMemo, useRef, useState } from "react";
import { Search } from "lucide-react";
import { createPortal } from "react-dom";
import type { SqlValue } from "../../types/connections";

import { matchesValueFilter, type ValueFilter } from "../../lib/result-value-filter";

const noSelection: ValueFilter = { mode: "include", values: new Set() };
const collator = new Intl.Collator("tr", { numeric: true });
const pageSize = 100;
const valueLabel = (value: SqlValue) => value === null ? "NULL" : value === "" ? "(Boş)" : String(value);

interface ColumnValueFilterProps {
  anchor: HTMLButtonElement;
  label: string;
  rows: SqlValue[][];
  column: number;
  value?: ValueFilter;
  onChange: (value?: ValueFilter) => void;
  onClose: () => void;
}

export function ColumnValueFilter({ anchor, label, rows, column, value, onChange, onClose }: ColumnValueFilterProps) {
  const panel = useRef<HTMLDivElement>(null);
  const master = useRef<HTMLInputElement>(null);
  const selected = value ?? noSelection;
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const values = useMemo(() => {
    const counts = new Map<SqlValue, number>();
    for (const row of rows) {
      const entry = row[column];
      counts.set(entry, (counts.get(entry) ?? 0) + 1);
    }
    return [...counts].map(([entry, count]) => {
      const label = valueLabel(entry);
      return { entry, count, label, search: label.toLocaleLowerCase("tr") };
    }).sort((a, b) => collator.compare(a.label, b.label));
  }, [rows, column]);
  const term = search.trim().toLocaleLowerCase("tr");
  const matches = useMemo(() => term ? values.filter((item) => item.search.includes(term)) : values, [term, values]);
  const checkedCount = matches.reduce((count, item) => count + Number(matchesValueFilter(selected, item.entry)), 0);
  const allChecked = matches.length > 0 && checkedCount === matches.length;
  const [position] = useState(() => {
    const rect = anchor.getBoundingClientRect();
    const width = Math.min(300, window.innerWidth - 16);
    const below = window.innerHeight - rect.bottom - 8;
    const above = rect.top - 8;
    const opensUp = below < 300 && above > below;
    return {
      width,
      left: Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8)),
      ...(opensUp ? { bottom: window.innerHeight - rect.top + 4 } : { top: rect.bottom + 4 }),
      maxHeight: Math.max(100, (opensUp ? above : below) - 4),
    };
  });

  useEffect(() => {
    if (master.current) master.current.indeterminate = checkedCount > 0 && !allChecked;
  }, [allChecked, checkedCount]);

  useEffect(() => {
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !panel.current?.contains(event.target) && !anchor.contains(event.target)) onClose();
    };
    document.addEventListener("pointerdown", outside);
    window.addEventListener("resize", onClose);
    return () => {
      document.removeEventListener("pointerdown", outside);
      window.removeEventListener("resize", onClose);
    };
  }, [anchor, onClose]);

  function setChecked(entries: Iterable<SqlValue>, checked: boolean) {
    const next = new Set(selected.values);
    for (const entry of entries) {
      if (checked === (selected.mode === "include")) next.add(entry);
      else next.delete(entry);
    }
    onChange(selected.mode === "include" && !next.size ? undefined : { mode: selected.mode, values: next });
  }

  const pageCount = Math.ceil(matches.length / pageSize);

  return createPortal(<div ref={panel} role="dialog" aria-label={label + " değer filtresi"} style={position}
    className="fixed z-50 flex flex-col overflow-hidden rounded-lg border border-border bg-background text-xs text-foreground shadow-xl"
    onKeyDown={(event) => {
      if (event.key === "Escape") { onClose(); anchor.focus(); }
    }}>
    <header className="shrink-0 border-b border-border/60 px-3 py-2 font-semibold">{label} filtresi</header>
    <div className="relative m-2 shrink-0">
      <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
      <input autoFocus type="search" aria-label={label + " değerlerinde ara"} value={search}
        onChange={(event) => { setSearch(event.target.value); setPage(0); }}
        placeholder="Değerlerde ara" className="w-full rounded-md border border-border bg-panel py-1.5 pl-7 pr-2 outline-none focus:border-accent" />
    </div>
    <label className="grid shrink-0 grid-cols-[16px_minmax(0,1fr)_3.5rem] items-center gap-2 border-y border-border/60 bg-panel px-3 py-1.5 text-muted">
      <input ref={master} type="checkbox" aria-label="Görünen değerleri seç" checked={allChecked} disabled={!matches.length}
        onChange={() => setChecked(matches.map((item) => item.entry), !allChecked)} />
      <span>Değer</span><span className="text-right">Adet</span>
    </label>
    <div className="min-h-0 max-h-48 overflow-y-auto overscroll-contain">
      {matches.slice(page * pageSize, (page + 1) * pageSize).map(({ entry, label, count }) => <label
        key={JSON.stringify(entry)} className="grid cursor-pointer grid-cols-[16px_minmax(0,1fr)_3.5rem] items-center gap-2 px-3 py-1 hover:bg-elevated">
        <input type="checkbox" checked={matchesValueFilter(selected, entry)} onChange={(event) => setChecked([entry], event.target.checked)} />
        <span className="truncate" title={label}>{label}</span>
        <span className="text-right tabular-nums text-muted">{count}</span>
      </label>)}
      {!matches.length && <p className="px-1 py-2 text-muted">Eşleşen değer yok.</p>}
    </div>
    {pageCount > 1 && <nav className="flex shrink-0 items-center justify-between" aria-label="Filtre değerleri sayfaları">
      <button type="button" disabled={!page} onClick={() => setPage(page - 1)} className="text-accent disabled:opacity-40">Önceki</button>
      <span>{page + 1}/{pageCount}</span>
      <button type="button" disabled={page + 1 >= pageCount} onClick={() => setPage(page + 1)} className="text-accent disabled:opacity-40">Sonraki</button>
    </nav>}
    <div className="flex shrink-0 items-center justify-between border-t border-border/60 px-3 py-2">
      <button type="button" onClick={() => onChange(undefined)} disabled={!value} className="text-accent disabled:opacity-40">Filtreyi temizle</button>
      <button type="button" onClick={() => { onClose(); anchor.focus(); }} className="text-muted hover:text-foreground">Kapat</button>
    </div>
  </div>, document.body);
}
