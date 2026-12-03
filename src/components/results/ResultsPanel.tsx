import { useMemo, useState } from "react";
import { type ColumnDef, type ColumnFiltersState, type VisibilityState, flexRender, getCoreRowModel, getFilteredRowModel, getSortedRowModel, useReactTable } from "@tanstack/react-table";
import { ArrowDownToLine, Braces, ChevronDown, ChevronsUpDown, LoaderCircle } from "lucide-react";
import { cn } from "../../lib/cn";
import { useStudioStore } from "../../store/studio-store";
import type { QueryExecutionResult, QueryResultSet, SqlValue } from "../../types/connections";

const numberFormat = new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 12 });
const pageSize = 250;

function ResultTable({ result }: { result: QueryResultSet }) {
  const fontSize = useStudioStore((state) => state.gridFontSize);
  const [rows, setRows] = useState(result.rows);
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<number>();
  const [edit, setEdit] = useState<{ row: number; column: number; text: string }>();

  function commitEdit() {
    if (!edit) return;
    const original = rows[edit.row][edit.column];
    const value = edit.text === String(original ?? "") ? original : edit.text;
    if (value !== original) setRows((current) => current.map((row, index) =>
      index === edit.row ? row.map((cell, column) => column === edit.column ? value : cell) : row));
    setEdit(undefined);
  }
  const [columnVisibility, setColumnVisibility] = useState<VisibilityState>({});
  const [columnFilters, setColumnFilters] = useState<ColumnFiltersState>([]);
  const columns = useMemo<ColumnDef<SqlValue[]>[]>(() => result.columns.map((name, index) => ({
    id: `column-${index}`,
    accessorFn: (row) => row[index],
    header: name || `(Sütun ${index + 1})`,
    size: 180,
    filterFn: (row, columnId, value: string) => String(row.getValue(columnId) ?? "").toLocaleLowerCase("tr").includes(value.toLocaleLowerCase("tr")),
  })), [result.columns]);
  const table = useReactTable({ data: rows, columns, state: { columnFilters, columnVisibility }, onColumnVisibilityChange: setColumnVisibility, onColumnFiltersChange: setColumnFilters, getCoreRowModel: getCoreRowModel(), getFilteredRowModel: getFilteredRowModel(), getSortedRowModel: getSortedRowModel() });

  const displayedRows = table.getRowModel().rows;
  const pageCount = Math.max(1, Math.ceil(displayedRows.length / pageSize));
  const currentPage = Math.min(page, pageCount - 1);
  const pageStart = currentPage * pageSize;
  const pageRows = displayedRows.slice(pageStart, pageStart + pageSize);
  const selectedColumn = selected === undefined ? undefined : table.getColumn("column-" + selected);
  const selectedIndex = selectedColumn?.getIsVisible() ? selected : undefined;
  let sum = 0;
  let numericCount = 0;
  if (selectedIndex !== undefined) {
    for (const row of displayedRows) {
      const value = row.original[selectedIndex];
      const numeric = typeof value === "number" ? value
        : typeof value === "string" && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim()) ? Number(value) : NaN;
      if (!Number.isFinite(numeric)) continue;
      sum += numeric;
      numericCount++;
    }
  }

  if (!result.columns.length) return <div className="flex flex-1 items-center justify-center text-xs text-muted">Sonuç döndüren bir sorgu çalıştırın.</div>;
  return <div className="flex min-h-0 min-w-0 flex-1 flex-col">
    <details className="shrink-0 border-b border-border px-2 py-1 text-xs">
      <summary className="cursor-pointer">Sütunları göster / gizle</summary>
      <div className="max-h-24 overflow-auto py-1">
        <button type="button" onClick={() => table.toggleAllColumnsVisible(true)} className="mb-1 text-accent">Tümünü göster</button>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {table.getAllLeafColumns().map((column) => <label key={column.id} className="flex items-center gap-1">
            <input type="checkbox" checked={column.getIsVisible()} onChange={column.getToggleVisibilityHandler()} />
            {String(column.columnDef.header)}
          </label>)}
        </div>
      </div>
    </details>
    <div className="min-h-0 min-w-0 flex-1 overflow-auto" tabIndex={0} role="region" aria-label="Sorgu sonuç tablosu">
    <table className="w-full table-fixed border-collapse font-mono" style={{ fontSize, minWidth: 48 + table.getVisibleLeafColumns().reduce((width, column) => width + column.getSize(), 0) }}>
      <thead className="sticky top-0 z-10 bg-elevated">
        {table.getHeaderGroups().map((group) => <tr key={group.id}><th className="w-12 border-b border-r border-border" rowSpan={2} />{group.headers.map((header) => <th key={header.id} style={{ width: header.getSize() }} className="border-b border-r border-border px-2 py-1.5 text-left font-sans font-semibold"><button type="button" className="flex w-full items-center justify-between" onClick={(event) => {
          setSelected(Number(header.column.id.slice("column-".length)));
          header.column.getToggleSortingHandler()?.(event);
        }}>{flexRender(header.column.columnDef.header, header.getContext())}{header.column.getIsSorted() === "desc" ? <ChevronDown className="h-3 w-3 text-accent" /> : <ChevronsUpDown className="h-3 w-3 text-muted" />}</button></th>)}</tr>)}
        <tr>{table.getLeafHeaders().filter((header) => header.column.getIsVisible()).map((header) => <th key={`${header.id}-filter`} className="border-b border-r border-border px-1.5 py-1"><input value={(header.column.getFilterValue() ?? "") as string} onChange={(event) => header.column.setFilterValue(event.target.value)} placeholder="Filtre..." className="h-6 w-full rounded border border-border bg-background px-2 font-sans text-foreground outline-none placeholder:text-muted focus:border-accent" /></th>)}</tr>
      </thead>
      <tbody>
        {pageRows.map((row, index) => <tr key={row.id} className="odd:bg-background even:bg-panel hover:bg-blue-500/10">
          <td className="border-b border-r border-border px-2 py-1 text-center text-muted">{pageStart + index + 1}</td>
          {row.getVisibleCells().map((cell) => {
            const column = Number(cell.column.id.slice("column-".length));
            const value = cell.getValue<SqlValue>();
            const editing = edit && edit.row === row.index && edit.column === column;
            const changed = value !== result.rows[row.index][column];
            return <td key={cell.id} className={cn("truncate border-b border-r border-border", selectedIndex === column && "bg-accent/10", changed && "text-accent")}>
              {editing ? <input autoFocus aria-label="Hücre değeri" value={edit.text}
                onFocus={(event) => event.currentTarget.select()}
                onChange={(event) => setEdit({ ...edit, text: event.target.value })}
                onBlur={() => setEdit(undefined)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") commitEdit();
                  if (event.key === "Escape") setEdit(undefined);
                }}
                className="w-full bg-background px-2 py-1.5 outline outline-1 outline-accent" />
                : <button type="button" onClick={() => setSelected(column)}
                  onDoubleClick={() => setEdit({ row: row.index, column, text: String(value ?? "") })}
                  onKeyDown={(event) => {
                    if (event.key !== "F2") return;
                    event.preventDefault();
                    setEdit({ row: row.index, column, text: String(value ?? "") });
                  }}
                  className="block w-full truncate px-2 py-1.5 text-left" title={value === null ? "NULL" : String(value)}>
                  {value === null ? <span className="italic text-muted">NULL</span> : String(value)}
                </button>}
            </td>;
          })}
        </tr>)}
      </tbody>
    </table>
    </div>
    {pageCount > 1 && <nav aria-label="Sonuç sayfaları" className="flex shrink-0 items-center gap-3 border-t border-border px-3 py-1 text-xs">
      <button type="button" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)} className="text-accent disabled:opacity-40">Önceki</button>
      <span>{currentPage + 1}/{pageCount} · {numberFormat.format(displayedRows.length)} satır</span>
      <button type="button" disabled={currentPage + 1 === pageCount} onClick={() => setPage(currentPage + 1)} className="text-accent disabled:opacity-40">Sonraki</button>
    </nav>}
    <div className="shrink-0 border-t border-border px-3 py-1 text-xs text-muted" aria-live="polite">
      {selectedIndex === undefined ? "Toplam için bir sütun seçin. Düzenlemek için çift tıklayın." :
        (result.columns[selectedIndex] || "Sütun " + (selectedIndex + 1)) + (numericCount ? " · Toplam: " + numberFormat.format(sum) + " · " + numericCount + " sayısal değer" : " · Sayısal değer yok")}
      {rows !== result.rows && " · Yerel değişiklikler"}
      {result.truncated && " · Sorgu başına 100.000 satır sınırına ulaşıldı."}
    </div>
  </div>;
}

function ResultGrids({ result }: { result: QueryExecutionResult }) {
  const [active, setActive] = useState(0);
  const [visited, setVisited] = useState([0]);
  return <>
    {result.resultSets.length > 1 && <nav aria-label="Sonuç kümeleri" className="flex shrink-0 gap-1 overflow-x-auto border-b border-border px-2">
      {result.resultSets.map((grid, index) => <button type="button" key={index} aria-pressed={active === index}
        className={cn("shrink-0 border-b-2 border-transparent px-2 py-1 text-xs", active === index && "border-accent text-accent")}
        onClick={() => {
          setActive(index);
          if (!visited.includes(index)) setVisited([...visited, index]);
        }}>Sonuç {index + 1} · {numberFormat.format(grid.rows.length)} satır</button>)}
    </nav>}
    {!result.resultSets.length && <div className="flex flex-1 items-center justify-center text-xs text-muted">Sonuç döndüren bir sorgu çalıştırın.</div>}
    {visited.map((index) => result.resultSets[index] && <div key={index} className={cn("min-h-0 min-w-0 flex-1 flex-col", active === index ? "flex" : "hidden")}>
      <ResultTable result={result.resultSets[index]} />
    </div>)}
  </>;
}

export function ResultsPanel() {
  const activeTab = useStudioStore((state) => state.activeResultTab);
  const setActiveTab = useStudioStore((state) => state.setActiveResultTab);
  const showMessage = useStudioStore((state) => state.showPhaseOneMessage);
  const result = useStudioStore((state) => state.queryResult);
  const [lastResult, setLastResult] = useState({ result, version: 0 });
  if (lastResult.result !== result) setLastResult({ result, version: lastResult.version + 1 });
  const running = useStudioStore((state) => state.queryRunning);
  return <section className="flex min-h-0 min-w-0 flex-col border-t border-border bg-panel">
    <div className="flex h-10 shrink-0 items-center border-b border-border px-2"><nav className="flex h-full items-end gap-1">{([["results", "Sonuçlar"], ["messages", "Mesajlar"], ["plan", "Yürütme planı"]] as const).map(([id, label]) => <button type="button" key={id} onClick={() => setActiveTab(id)} className={cn("h-full border-b-2 border-transparent px-3 text-xs text-muted", activeTab === id && "border-accent text-accent")}>{label}</button>)}</nav>{running && <span className="ml-2 flex items-center gap-1 text-xs text-accent"><LoaderCircle className="h-3.5 w-3.5 animate-spin" />Çalıştırılıyor</span>}<div className="flex-1" /><button type="button" onClick={() => showMessage("CSV dışa aktarma")} className="export-button"><ArrowDownToLine /> CSV</button><button type="button" onClick={() => showMessage("Excel dışa aktarma")} className="export-button"><ArrowDownToLine /> Excel</button><button type="button" onClick={() => showMessage("JSON dışa aktarma")} className="export-button"><Braces /> JSON</button></div>
    {activeTab === "results" ? <ResultGrids key={lastResult.version} result={result} /> : activeTab === "messages" ? <div className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap p-4 font-mono text-xs">{result.message}</div> : <div className="flex flex-1 items-center justify-center text-xs text-muted">Yürütme planı henüz etkin değil.</div>}
  </section>;
}
