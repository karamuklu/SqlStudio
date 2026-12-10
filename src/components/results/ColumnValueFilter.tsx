import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { SqlValue } from "../../types/connections";

import { matchesValueFilter, normalizeValueFilter, type ValueFilter } from "../../lib/result-value-filter";

const allValues: ValueFilter = { mode: "exclude", values: new Set() };
const collator = new Intl.Collator("tr", { numeric: true });
const pageSize = 100;
const valueLabel = (value: SqlValue) => value === null ? "NULL" : value === "" ? "(Boş)" : String(value);

interface ColumnValueFilterProps {
  anchor: HTMLButtonElement;
  label: string;
  rows: SqlValue[][];
  column: number;
  value?: ValueFilter;
  onApply: (value?: ValueFilter) => void;
  onClose: () => void;
}

export function ColumnValueFilter({ anchor, label, rows, column, value, onApply, onClose }: ColumnValueFilterProps) {
  const panel = useRef<HTMLDivElement>(null);
  const master = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState(value ?? allValues);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const values = useMemo(() => [...new Set(rows.map((row) => row[column]))]
    .map((entry) => ({ entry, label: valueLabel(entry), search: valueLabel(entry).toLocaleLowerCase("tr") }))
    .sort((a, b) => collator.compare(a.label, b.label)), [rows, column]);
  const term = search.trim().toLocaleLowerCase("tr");
  const matches = useMemo(() => term ? values.filter((item) => item.search.includes(term)) : values, [term, values]);
  const checkedCount = matches.reduce((count, item) => count + Number(matchesValueFilter(draft, item.entry)), 0);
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
    const next = new Set(draft.values);
    for (const entry of entries) {
      if (checked === (draft.mode === "include")) next.add(entry);
      else next.delete(entry);
    }
    setDraft({ mode: draft.mode, values: next });
  }

  const apply = () => {
    onApply(normalizeValueFilter(draft, values.map((item) => item.entry)));
    anchor.focus();
  };
  const pageCount = Math.ceil(matches.length / pageSize);

  return createPortal(<div ref={panel} role="dialog" aria-label={label + " değer filtresi"} style={position}
    className="fixed z-50 flex flex-col gap-2 rounded border border-border bg-panel p-2 text-xs text-foreground shadow-lg"
    onKeyDown={(event) => {
      if (event.key === "Escape") { onClose(); anchor.focus(); }
      if (event.key === "Enter" && event.target instanceof HTMLInputElement && event.target.type === "search") apply();
    }}>
    <input autoFocus type="search" aria-label={label + " değerlerinde ara"} value={search}
      onChange={(event) => { setSearch(event.target.value); setPage(0); }}
      placeholder="Değerlerde ara…" className="w-full shrink-0 rounded border border-border bg-background px-2 py-1" />
    <label className="flex shrink-0 items-center gap-2 border-b border-border pb-2">
      <input ref={master} type="checkbox" checked={allChecked} disabled={!matches.length} onChange={() => {
        if (!term) setDraft(allChecked ? { mode: "include", values: new Set() } : allValues);
        else setChecked(matches.map((item) => item.entry), !allChecked);
      }} />
      {term ? "Arama sonuçlarını seç" : "Tüm değerleri seç"} <span className="ml-auto text-muted">{matches.length}</span>
    </label>
    <div className="min-h-0 max-h-48 overflow-y-auto overscroll-contain">
      {matches.slice(page * pageSize, (page + 1) * pageSize).map(({ entry, label }) => <label
        key={JSON.stringify(entry)} className="flex cursor-pointer items-center gap-2 rounded px-1 py-1 hover:bg-elevated">
        <input type="checkbox" checked={matchesValueFilter(draft, entry)} onChange={(event) => setChecked([entry], event.target.checked)} />
        <span className="truncate" title={label}>{label}</span>
      </label>)}
      {!matches.length && <p className="px-1 py-2 text-muted">Eşleşen değer yok.</p>}
    </div>
    {pageCount > 1 && <nav className="flex shrink-0 items-center justify-between" aria-label="Filtre değerleri sayfaları">
      <button type="button" disabled={!page} onClick={() => setPage(page - 1)} className="text-accent disabled:opacity-40">Önceki</button>
      <span>{page + 1}/{pageCount}</span>
      <button type="button" disabled={page + 1 >= pageCount} onClick={() => setPage(page + 1)} className="text-accent disabled:opacity-40">Sonraki</button>
    </nav>}
    <div className="flex shrink-0 items-center justify-between border-t border-border pt-2">
      <button type="button" onClick={() => { onApply(undefined); anchor.focus(); }} className="text-accent">Filtreyi temizle</button>
      <button type="button" onClick={apply} className="rounded bg-accent px-3 py-1 text-white">Uygula</button>
    </div>
  </div>, document.body);
}
