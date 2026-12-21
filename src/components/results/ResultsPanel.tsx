import { createPortal } from "react-dom";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { type ColumnDef, type ColumnFiltersState, type ColumnOrderState, type VisibilityState, flexRender, getCoreRowModel, getFilteredRowModel, getSortedRowModel, useReactTable } from "@tanstack/react-table";
import { ArrowDownToLine, Braces, ChevronLeft, ChevronRight, ChevronDown, ChevronUp, ChevronsUpDown, Filter, GripVertical, LoaderCircle } from "lucide-react";
import { ExecutionPlan } from "./ExecutionPlan";
import { ColumnValueFilter } from "./ColumnValueFilter";
import { matchesValueFilter, type ValueFilter } from "../../lib/result-value-filter";
import { connectionApi, getGridSource } from "../../lib/connection-api";
import { downloadText } from "../../lib/download-text";
import { resultExport, type ResultExportFormat } from "../../lib/result-export";
import { cn } from "../../lib/cn";
import { useStudioStore } from "../../store/studio-store";
import type { QueryExecutionResult, QueryResultSet, SqlValue } from "../../types/connections";

const numberFormat = new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 12 });
const pageSize = 250;

function ResultTable({ result, source, search, controls }: { result: QueryResultSet; source: ReturnType<typeof getGridSource>; search: string; controls: HTMLDivElement | null }) {
  const fontSize = useStudioStore((state) => state.gridFontSize);
  const [rows, setRows] = useState(result.rows);
  const [page, setPage] = useState(0);
  const [showAll, setShowAll] = useState(true);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(320);
  const [selected, setSelected] = useState<number>();
  const [selection, setSelection] = useState<{ kind: "all" } | { kind: "rows"; anchor: number; rows: ReadonlySet<number> } | { kind: "cell"; row: number; column: number }>();
  const [filter, setFilter] = useState<{ id: string; anchor: HTMLButtonElement }>();
  const [menu, setMenu] = useState<{ x: number; y: number }>();
  const [feedback, setFeedback] = useState("");
  const menuRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const grid = gridRef.current;
    if (!grid) return;
    const observer = new ResizeObserver(() => setViewportHeight(grid.clientHeight));
    observer.observe(grid);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!menu) return;
    menuRef.current?.querySelector("button")?.focus();
    const close = (event: PointerEvent) => {
      if (event.target instanceof Node && !menuRef.current?.contains(event.target)) setMenu(undefined);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [menu]);
  const [edit, setEdit] = useState<{ row: number; column: number; text: string }>();

  const [savedRows, setSavedRows] = useState(result.rows);
  const [pending, setPending] = useState<ReadonlySet<number>>(new Set());
  const saving = useRef(false);
  const [savingRow, setSavingRow] = useState<number>();
  const [saveBlocked, setSaveBlocked] = useState(false);

  function updateLocalRow(index: number, values: SqlValue[]) {
    setRows((current) => current.map((row, rowIndex) => rowIndex === index ? values : row));
  }

  function stageEdit() {
    if (!edit) return;
    const original = savedRows[edit.row][edit.column];
    const current = rows[edit.row][edit.column];
    const value = edit.text === String(original ?? "") && original !== null ? original
      : edit.text === String(current ?? "") ? current : edit.text;
    const values = rows[edit.row].map((cell, column) => column === edit.column ? value : cell);
    updateLocalRow(edit.row, values);
    setPending((previous) => {
      const next = new Set(previous);
      if (values.some((cell, column) => cell !== savedRows[edit.row][column])) next.add(edit.row);
      else next.delete(edit.row);
      return next;
    });
    setEdit(undefined);
    gridRef.current?.focus();
    return values;
  }

  async function saveRow(index: number, values = rows[index]) {
    if (saving.current || saveBlocked) return;
    const original = savedRows[index];
    const edits = values.flatMap((value, column) =>
      value === original[column] ? [] : [{ column, text: String(value ?? "") }]);
    if (!edits.length) return;
    if (!source || source.request.profile.readonly) {
      setFeedback("Bu sonuç yalnızca yerel olarak düzenlenebilir.");
      return;
    }
    saving.current = true;
    setSavingRow(index);
    setFeedback("Satır kaydediliyor…");
    try {
      const updated = await connectionApi.updateGridRow(source, result.columns, original, edits);
      setSavedRows((current) => current.map((row, rowIndex) => rowIndex === index ? updated : row));
      updateLocalRow(index, updated);
      setPending((previous) => {
        const next = new Set(previous);
        next.delete(index);
        return next;
      });
      setFeedback("1 satır kaydedildi.");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message.startsWith("Kaydetme sonucu doğrulanamadı.")) setSaveBlocked(true);
      setFeedback(message);
    } finally {
      saving.current = false;
      setSavingRow(undefined);
    }
  }
  const [columnVisibility, setColumnVisibility] = useState<VisibilityState>({});
  const [columnFilters, setColumnFilters] = useState<ColumnFiltersState>([]);
  const [columnOrder, setColumnOrder] = useState<ColumnOrderState>([]);
  const columnDrag = useRef<{ id: string; startX: number }>();
  const [dropTarget, setDropTarget] = useState<string>();
  function columnAt(x: number, y: number) {
    const header = document.elementFromPoint(x, y)?.closest<HTMLElement>("th[data-result-column]");
    return header && gridRef.current?.contains(header) ? header.dataset.resultColumn : undefined;
  }
  const columns = useMemo<ColumnDef<SqlValue[]>[]>(() => result.columns.map((name, index) => ({
    id: `column-${index}`,
    accessorFn: (row) => row[index],
    header: name || `(Sütun ${index + 1})`,
    size: 180,
    minSize: 72,
    filterFn: (row, columnId, value: ValueFilter) => matchesValueFilter(value, row.getValue(columnId)),
  })), [result.columns]);
  const searchTerm = search.trim().toLowerCase();
  useEffect(() => setPage(0), [searchTerm]);
  const table = useReactTable({
    data: rows, columns, state: { columnFilters, columnVisibility, columnOrder, globalFilter: searchTerm },
    getColumnCanGlobalFilter: (column) => column.id === "column-0",
    globalFilterFn: (row, _column, term: string) => row.original.some((value) => String(value ?? "NULL").toLowerCase().includes(term)),
    columnResizeMode: "onChange",
    onColumnVisibilityChange: setColumnVisibility, onColumnFiltersChange: setColumnFilters,
    getCoreRowModel: getCoreRowModel(), getFilteredRowModel: getFilteredRowModel(), getSortedRowModel: getSortedRowModel(),
  });

  const displayedRows = table.getRowModel().rows;
  const pageCount = Math.max(1, Math.ceil(displayedRows.length / pageSize));
  const currentPage = Math.min(page, pageCount - 1);
  const pageStart = showAll ? 0 : currentPage * pageSize;
  const pageEnd = showAll ? displayedRows.length : Math.min(pageStart + pageSize, displayedRows.length);
  const rowHeight = fontSize + 12;
  const overscan = 8;
  const start = Math.min(Math.max(0, pageEnd - pageStart - 1), Math.max(0, Math.floor(scrollTop / rowHeight) - overscan));
  const end = Math.min(pageEnd - pageStart, start + Math.ceil(viewportHeight / rowHeight) + overscan * 2);
  const pageRows = displayedRows.slice(pageStart + start, pageStart + end);
  useEffect(() => {
    if (gridRef.current) gridRef.current.scrollTop = 0;
    setScrollTop(0);
  }, [currentPage, showAll, columnFilters, searchTerm]);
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

  const visibleColumns = table.getVisibleLeafColumns();
  function moveColumn(from: string, to: string) {
    if (from === to) return;
    const order = columnOrder.length ? [...columnOrder] : columns.map((_, index) => "column-" + index);
    const source = order.indexOf(from);
    const target = order.indexOf(to);
    if (source < 0 || target < 0) return;
    order.splice(source, 1);
    order.splice(target, 0, from);
    setColumnOrder(order);
  }
  const selectAll = () => { setSelection({ kind: "all" }); setSelected(undefined); };
  const selectCell = (row: number, column: number) => {
    setSelection({ kind: "cell", row, column });
    setSelected(column);
  };
  const selectRow = (row: number, extend: boolean) => {
    const anchor = extend && selection?.kind === "rows" ? selection.anchor : row;
    const anchorIndex = displayedRows.findIndex((item) => item.index === anchor);
    const endIndex = displayedRows.findIndex((item) => item.index === row);
    const range = anchorIndex < 0 ? [row] : displayedRows.slice(
      Math.min(anchorIndex, endIndex), Math.max(anchorIndex, endIndex) + 1,
    ).map((item) => item.index);
    setSelected(undefined);
    setSelection({ kind: "rows", anchor: anchorIndex < 0 ? row : anchor, rows: new Set(range) });
  };
  const rowSelected = (row: number) => selection?.kind === "all" || selection?.kind === "rows" && selection.rows.has(row);
  const selectionData = () => {
    const columnIndex = selection?.kind === "cell" ? selection.column : selection ? undefined : selectedIndex;
    const picked = columnIndex === undefined ? visibleColumns : visibleColumns.filter((column) => column.id === "column-" + columnIndex);
    const pickedRows = selection?.kind === "rows" ? displayedRows.filter((row) => selection.rows.has(row.index))
      : selection?.kind === "cell" ? displayedRows.filter((row) => row.index === selection.row) : displayedRows;
    return {
      headers: picked.map((column) => String(column.columnDef.header)),
      cells: pickedRows.map((row) => picked.map((column) => String(row.getValue(column.id) ?? "NULL"))),
    };
  };
  const copy = async (withHeaders: boolean) => {
    const { headers, cells } = selectionData();
    try {
      await navigator.clipboard.writeText((withHeaders ? [headers, ...cells] : cells).map((row) => row.join("\t")).join("\r\n"));
      setFeedback("Seçim kopyalandı.");
    } catch {
      setFeedback("Pano erişimi sağlanamadı.");
    }
  };
  const save = (format: ResultExportFormat) => {
    const headers = visibleColumns.map((column) => String(column.columnDef.header));
    if (!headers.length) {
      setFeedback("Dışa aktarmak için en az bir sütun gösterin.");
      return;
    }
    const values = (function* () {
      for (const row of displayedRows) yield visibleColumns.map((column) => row.getValue<SqlValue>(column.id));
    })();
    const { parts, contentType, extension } = resultExport(format, headers, values);
    downloadText("sqlstudio-sonuclar." + extension, parts, contentType);
  };
  const print = () => {
    const { headers, cells } = selectionData();
    if (headers.length * cells.length > 50_000) {
      setFeedback("Yazdırmak için daha küçük bir seçim yapın veya sonuçları CSV olarak kaydedin.");
      return;
    }
    const frame = document.createElement("iframe");
    frame.style.cssText = "position:fixed;width:0;height:0;border:0";
    document.body.append(frame);
    const target = frame.contentDocument;
    const printWindow = frame.contentWindow;
    if (!target || !printWindow) { frame.remove(); return; }
    target.title = "SqlStudio sonuçları";
    const table = target.createElement("table");
    table.style.cssText = "border-collapse:collapse;font:11px monospace";
    for (const [index, values] of [headers, ...cells].entries()) {
      const row = table.insertRow();
      for (const value of values) {
        const cell = target.createElement(index ? "td" : "th");
        cell.style.cssText = "border:1px solid #aaa;padding:4px";
        cell.textContent = value;
        row.append(cell);
      }
    }
    target.body.append(table);
    printWindow.addEventListener("afterprint", () => frame.remove(), { once: true });
    printWindow.print();
  };
  const menuActions = [
    ["Kopyala", () => void copy(false), "Ctrl+C"],
    ["Başlıklarla kopyala", () => void copy(true), "Ctrl+Shift+C"],
    ["Tümünü seç", selectAll, "Ctrl+A"],
    ["Sonuçları CSV olarak kaydet", () => save("csv"), ""],
    ["Yazdır / Sayfa ayarı", print, ""],
  ] as const;
  if (!result.columns.length) return <div className="flex flex-1 items-center justify-center text-xs text-muted">Sonuç döndüren bir sorgu çalıştırın.</div>;
  return <div className="flex min-h-0 min-w-0 flex-1 flex-col">
    <div className="flex shrink-0 items-start gap-1 border-b border-border">
    <details className="min-w-0 flex-1 px-2 py-1 text-xs">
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
    <button type="button" onClick={() => save("csv")} className="export-button"><ArrowDownToLine /> CSV</button>
    <button type="button" onClick={() => save("excel")} className="export-button" title="Excel XML olarak indir"><ArrowDownToLine /> Excel</button>
    <button type="button" onClick={() => save("json")} className="export-button"><Braces /> JSON</button>
    </div>
    <div ref={gridRef} onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)} className="min-h-0 w-full min-w-0 flex-1 overflow-x-scroll overflow-y-auto" tabIndex={0} role="region" aria-label="Sorgu sonuç tablosu"
      onKeyDown={(event) => {
        if (event.target instanceof HTMLInputElement || !(event.ctrlKey || event.metaKey)) return;
        const key = event.key.toLowerCase();
        if (key === "enter") {
          const focusedRow = (event.target as HTMLElement).closest<HTMLElement>("[data-result-row]");
          const row = focusedRow ? Number(focusedRow.dataset.resultRow) : selection?.kind === "cell" ? selection.row : undefined;
          if (row !== undefined) {
            event.preventDefault();
            event.stopPropagation();
            if (!event.repeat) void saveRow(row);
          }
          return;
        }
        if (key !== "a" && key !== "c") return;
        event.preventDefault();
        if (key === "a") selectAll();
        else void copy(event.shiftKey);
      }}
      onContextMenu={(event) => {
        if (event.target instanceof HTMLInputElement) return;
        event.preventDefault();
        setMenu({ x: Math.max(4, Math.min(event.clientX, window.innerWidth - 260)), y: Math.max(4, Math.min(event.clientY, window.innerHeight - 190)) });
      }}>
    <table className="table-fixed border-collapse font-mono" style={{ fontSize, width: 36 + visibleColumns.reduce((width, column) => width + column.getSize(), 0) }}>
      <colgroup>
        <col style={{ width: 36 }} />
        {visibleColumns.map((column) => <col key={column.id} style={{ width: column.getSize() }} />)}
      </colgroup>
      <thead className="sticky top-0 z-10 bg-elevated">
        {table.getHeaderGroups().map((group) => <tr key={group.id}>
          <th className="sticky left-0 z-20 w-9 border-b border-r border-border/40 bg-elevated"><button type="button" className={cn("block h-7 w-full hover:bg-accent/10", selection?.kind === "all" && "bg-accent/20")} aria-label="Tüm satır ve sütunları seç" aria-pressed={selection?.kind === "all"} onClick={selectAll} /></th>
          {group.headers.map((header) => {
            const column = header.column;
            const label = String(column.columnDef.header);
            const sorted = column.getIsSorted();
            const dataType = result.columnTypes?.[Number(column.id.slice("column-".length))];
            return <th key={header.id}
              data-result-column={column.id}
              className={cn("relative border-b border-border/70 px-2 py-1 text-left font-mono font-medium", dropTarget === column.id && "bg-accent/20")}>
              <div className="flex items-center gap-1">
                <button type="button" title="Sütunu sürükle veya Alt+Sol / Alt+Sağ ile taşı"
                  aria-label={label + " sütununu taşı"} className="touch-none select-none cursor-grab rounded p-1 text-muted hover:text-accent active:cursor-grabbing"
                  onPointerDown={(event) => {
                    if (!event.isPrimary || event.button !== 0) return;
                    columnDrag.current = { id: column.id, startX: event.clientX };
                    event.currentTarget.setPointerCapture(event.pointerId);
                  }}
                  onPointerMove={(event) => {
                    const drag = columnDrag.current;
                    if (!drag || !event.currentTarget.hasPointerCapture(event.pointerId) || Math.abs(event.clientX - drag.startX) < 4) return;
                    const grid = gridRef.current;
                    if (grid) {
                      const bounds = grid.getBoundingClientRect();
                      if (event.clientX > bounds.right - 32) grid.scrollLeft += 24;
                      else if (event.clientX < bounds.left + 32) grid.scrollLeft -= 24;
                    }
                    const target = columnAt(event.clientX, event.clientY);
                    setDropTarget(target === drag.id ? undefined : target);
                  }}
                  onPointerUp={(event) => {
                    const drag = columnDrag.current;
                    if (!drag || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
                    const target = columnAt(event.clientX, event.clientY);
                    if (target && Math.abs(event.clientX - drag.startX) >= 4) moveColumn(drag.id, target);
                  }}
                  onLostPointerCapture={() => {
                    columnDrag.current = undefined;
                    setDropTarget(undefined);
                  }}
                  onKeyDown={(event) => {
                    if (!event.altKey || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
                    event.preventDefault();
                    const index = visibleColumns.findIndex((item) => item.id === column.id);
                    const target = visibleColumns[index + (event.key === "ArrowLeft" ? -1 : 1)];
                    if (target) moveColumn(column.id, target.id);
                  }}><GripVertical className="h-3 w-3" /></button>
                <button type="button" className="min-w-0 flex-1 truncate text-left" title={label} onClick={() => {
                  setSelection(undefined);
                  setSelected(Number(column.id.slice("column-".length)));
                }}>
                  <span className="block truncate">{flexRender(column.columnDef.header, header.getContext())}</span>
                  {dataType && <span className="block truncate font-mono text-[10px] font-normal text-muted">{dataType}</span>}
                </button>
                <button type="button" title={label + " filtresi"} aria-label={label + " filtresi"} aria-expanded={filter?.id === column.id}
                  className={cn("rounded p-1 hover:bg-accent/10", column.getIsFiltered() ? "text-accent" : "text-muted")}
                  onClick={(event) => setFilter(filter?.id === column.id ? undefined : { id: column.id, anchor: event.currentTarget })}><Filter className="h-3 w-3" /></button>
                <button type="button" title={label + " sırala"} aria-label={label + " sırala"} onClick={column.getToggleSortingHandler()}
                  className={cn("rounded p-1 hover:bg-accent/10", sorted ? "text-accent" : "text-muted")}>
                  {sorted === "desc" ? <ChevronDown className="h-3 w-3" /> : sorted === "asc" ? <ChevronUp className="h-3 w-3" /> : <ChevronsUpDown className="h-3 w-3" />}
                </button>
              </div>
              {filter?.id === column.id && <ColumnValueFilter anchor={filter.anchor} label={label}
                rows={rows} column={Number(column.id.slice("column-".length))} value={column.getFilterValue() as ValueFilter | undefined}
                onClose={() => setFilter(undefined)} onChange={(value) => {
                  column.setFilterValue(value);
                  setPage(0);
                }} />}
              <button type="button" aria-label={label + " sütun genişliğini değiştir"} title="Sütunu boyutlandır · Çift tıkla: içeriğe sığdır"
                className={cn("absolute inset-y-0 right-0 z-10 w-2 cursor-col-resize touch-none select-none hover:bg-accent/40 focus-visible:bg-accent/40",
                  column.getIsResizing() && "bg-accent")}
                onMouseDown={header.getResizeHandler()} onTouchStart={header.getResizeHandler()}
                onDoubleClick={(event) => {
                  const canvas = document.createElement("canvas").getContext("2d");
                  const header = event.currentTarget.closest("th");
                  if (!canvas || !header) return;
                  const font = window.getComputedStyle(header);
                  canvas.font = font.fontSize + " " + font.fontFamily;
                  const measure = (text: string) => canvas.measureText(text.slice(0, 240)).width;
                  const longestCell = pageRows.reduce((width, row) => {
                    const text = String(row.getValue(column.id) ?? "NULL");
                    return Math.max(width, measure(text));
                  }, 0);
                  const width = Math.ceil(Math.max(measure(label) + 84, measure(dataType ?? "") + 84, longestCell + 20));
                  table.setColumnSizing((sizes) => ({ ...sizes, [column.id]: Math.min(640, width) }));
                }}
                onKeyDown={(event) => {
                  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                  event.preventDefault();
                  const width = column.getSize() + (event.key === "ArrowLeft" ? -8 : 8);
                  table.setColumnSizing((sizes) => ({ ...sizes, [column.id]: Math.max(column.columnDef.minSize ?? 0, width) }));
                }} />
            </th>;
          })}
        </tr>)}
      </thead>
      <tbody style={{ lineHeight: `${rowHeight - 1}px` }}>
        {start > 0 && <tr aria-hidden="true"><td colSpan={visibleColumns.length + 1} style={{ height: start * rowHeight }} className="p-0" /></tr>}
        {pageRows.map((row, index) => <tr key={row.id} data-result-row={row.index} className="bg-background hover:bg-accent/10">
          <td className={cn("sticky left-0 z-[1] border-b border-r border-border/50 bg-panel text-center text-muted", rowSelected(row.index) && "bg-accent/20")}>
            <button type="button" className="block w-full" aria-label={`${pageStart + start + index + 1}. satırı seç`} aria-pressed={rowSelected(row.index)} onClick={(event) => selectRow(row.index, event.shiftKey)}>{pageStart + start + index + 1}</button>
          </td>
          {row.getVisibleCells().map((cell) => {
            const column = Number(cell.column.id.slice("column-".length));
            const value = cell.getValue<SqlValue>();
            const editing = edit && edit.row === row.index && edit.column === column;
            const changed = value !== savedRows[row.index][column];
            const picked = rowSelected(row.index) || selection?.kind === "cell" && selection.row === row.index && selection.column === column;
            return <td key={cell.id} onContextMenu={() => { if (!picked) selectCell(row.index, column); }} className={cn("truncate border-b border-r border-border/40", picked ? "bg-accent/20" : selectedIndex === column && "bg-accent/10", changed && "text-accent")}>
              {editing ? <input autoFocus aria-label="Hücre değeri" value={edit.text}
                onFocus={(event) => event.currentTarget.select()}
                onChange={(event) => setEdit({ ...edit, text: event.target.value })}
                onBlur={() => setEdit(undefined)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    event.stopPropagation();
                    if (event.repeat) return;
                    const values = stageEdit();
                    if (values && (event.ctrlKey || event.metaKey)) void saveRow(row.index, values);
                  }
                  if (event.key === "Escape") setEdit(undefined);
                }}
                className="w-full bg-background px-2 outline outline-1 outline-accent" />
                : <button type="button" onClick={() => selectCell(row.index, column)}
                  onDoubleClick={() => {
                    if (savingRow !== row.index) setEdit({ row: row.index, column, text: String(value ?? "") });
                  }}
                  onKeyDown={(event) => {
                    if (event.key !== "F2" || savingRow === row.index) return;
                    selectCell(row.index, column);
                    event.preventDefault();
                    setEdit({ row: row.index, column, text: String(value ?? "") });
                  }}
                  className={cn("block w-full truncate px-2", typeof value === "number" ? "text-right tabular-nums" : "text-left")} title={value === null ? "NULL" : String(value)}>
                  {value === null ? <span className="italic text-muted">NULL</span> : String(value)}
                </button>}
            </td>;
          })}
        </tr>)}
        {pageStart + end < pageEnd && <tr aria-hidden="true"><td colSpan={visibleColumns.length + 1} style={{ height: (pageEnd - pageStart - end) * rowHeight }} className="p-0" /></tr>}
      </tbody>
    </table>
    </div>
    {menu && <div ref={menuRef} role="menu" aria-label="Sonuç işlemleri" style={{ left: menu.x, top: menu.y }}
      className="fixed z-50 w-64 rounded border border-border bg-panel p-1 shadow-lg"
      onKeyDown={(event) => {
        const buttons = Array.from(event.currentTarget.querySelectorAll("button"));
        const focused = buttons.indexOf(document.activeElement as HTMLButtonElement);
        if (event.key === "Escape") { setMenu(undefined); gridRef.current?.focus(); }
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          buttons[(focused + buttons.length + (event.key === "ArrowDown" ? 1 : -1)) % buttons.length]?.focus();
        }
      }}>
      {menuActions.map(([label, action, shortcut]) => <button key={label} type="button" role="menuitem"
        className="flex w-full justify-between rounded px-2 py-1.5 text-left text-xs hover:bg-elevated focus:bg-elevated"
        onClick={() => { action(); setMenu(undefined); gridRef.current?.focus(); }}>
        <span>{label}</span><span className="text-muted">{shortcut}</span>
      </button>)}
    </div>}
    <div className="flex shrink-0 items-center justify-end gap-1 border-t border-border px-2 py-0.5">
      {searchTerm && <span className="mr-auto text-xs text-muted" role="status">{numberFormat.format(displayedRows.length)} eşleşen satır</span>}
      <button type="button" className="rounded p-1 hover:bg-accent/10" aria-label="Sonuçları sola kaydır" title="Sola kaydır"
        onClick={() => gridRef.current?.scrollBy({ left: -gridRef.current.clientWidth * 0.75, behavior: "smooth" })}><ChevronLeft className="h-4 w-4" /></button>
      <button type="button" className="rounded p-1 hover:bg-accent/10" aria-label="Sonuçları sağa kaydır" title="Sağa kaydır"
        onClick={() => gridRef.current?.scrollBy({ left: gridRef.current.clientWidth * 0.75, behavior: "smooth" })}><ChevronRight className="h-4 w-4" /></button>
    </div>
    {controls && createPortal(
      <nav aria-label="Sonuç sayfaları" className="flex shrink-0 items-center gap-2 whitespace-nowrap text-xs">
        <select aria-label="Satır görünümü" value={showAll ? "all" : "paged"}
          onChange={(event) => { setShowAll(event.target.value === "all"); setPage(0); }}
          className="rounded border border-border bg-background px-1 py-0.5">
          <option value="all">Tümünü göster</option>
          <option value="paged">{pageSize} satır / sayfa</option>
        </select>
        {!showAll && <button type="button" aria-label="Önceki sayfa" disabled={!currentPage}
          onClick={() => setPage(currentPage - 1)} className="text-accent disabled:opacity-40"><ChevronLeft className="h-4 w-4" /></button>}
        <span>{!showAll && `${currentPage + 1}/${pageCount} · `}{numberFormat.format(displayedRows.length)} satır</span>
        {!showAll && <button type="button" aria-label="Sonraki sayfa" disabled={currentPage + 1 === pageCount}
          onClick={() => setPage(currentPage + 1)} className="text-accent disabled:opacity-40"><ChevronRight className="h-4 w-4" /></button>}
      </nav>, controls)}
    <div className="shrink-0 border-t border-border px-3 py-1 text-xs text-muted" aria-live="polite">
      {selectedIndex === undefined ? "Toplam için bir sütun seçin. Düzenlemek için çift tıklayın." :
        (result.columns[selectedIndex] || "Sütun " + (selectedIndex + 1)) + (numericCount ? " · Toplam: " + numberFormat.format(sum) + " · " + numericCount + " sayısal değer" : " · Sayısal değer yok")}
      {selection?.kind === "all" && ` · ${numberFormat.format(displayedRows.length)} satır × ${visibleColumns.length} sütun seçili`}
      {selection?.kind === "rows" && ` · ${numberFormat.format(selection.rows.size)} satır seçili`}
      {feedback && " · " + feedback}
      {pending.size > 0 && ` · ${pending.size} satır kaydedilmeyi bekliyor${source && !source.request.profile.readonly ? ` · ${source.request.profile.name} / ${source.database} · Ctrl+Enter` : " · Yerel değişiklikler"}`}
      {result.truncated && " · Sorgu başına 100.000 satır sınırına ulaşıldı."}
    </div>
  </div>;
}

function ResultGrids({ result, search, controls }: { result: QueryExecutionResult; search: string; controls: HTMLDivElement | null }) {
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
      <ResultTable result={result.resultSets[index]} source={getGridSource(result)} search={search} controls={active === index ? controls : null} />
    </div>)}
  </>;
}

export function ResultsPanel() {
  const activeTab = useStudioStore((state) => state.activeResultTab);
  const setActiveTab = useStudioStore((state) => state.setActiveResultTab);
  const result = useStudioStore((state) => state.queryResult);
  const [lastResult, setLastResult] = useState({ result, version: 0 });
  if (lastResult.result !== result) setLastResult({ result, version: lastResult.version + 1 });
  const running = useStudioStore((state) => state.queryRunning);
  const failed = !running && !result.succeeded && result.message !== "Henüz sorgu çalıştırılmadı.";
  const partialRows = result.resultSets.reduce((count, set) => count + set.rows.length, 0);
  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search);
  const [controls, setControls] = useState<HTMLDivElement | null>(null);
  return <section className="flex min-h-0 min-w-0 flex-col border-t border-border bg-panel">
    <div className="flex h-10 shrink-0 items-center border-b border-border px-2"><nav className="flex h-full items-end gap-1">{([["results", "Sonuçlar"], ["messages", "Mesajlar"], ["plan", "Yürütme planı"]] as const).map(([id, label]) => <button type="button" key={id} onClick={() => setActiveTab(id)} className={cn("h-full border-b-2 border-transparent px-3 text-xs text-muted", activeTab === id && "border-accent text-accent", id === "messages" && failed && "font-semibold text-red-500")}>{label}{id === "messages" && failed && <span className="ml-1" aria-label="Sorgu hatası">●</span>}</button>)}</nav><div ref={setControls} className="ml-3" />{running && <span className="ml-2 flex items-center gap-1 text-xs text-accent"><LoaderCircle className="h-3.5 w-3.5 animate-spin" />Çalıştırılıyor</span>}<div className="min-w-0 flex-1" />{activeTab === "results" && result.resultSets.length > 0 && <input type="search" aria-label="Sonuçlarda ara" placeholder="Sonuçlarda ara…" value={search} onChange={(event) => setSearch(event.target.value)} className="mr-2 w-40 min-w-0 shrink rounded border border-border bg-background px-2 py-1 text-xs" />}</div>
    <div hidden={activeTab !== "results"} className={cn("min-h-0 min-w-0 flex-1 flex-col", activeTab === "results" && "flex")}>
      {failed && <div role="alert" className="flex shrink-0 items-center justify-between gap-2 border-b border-red-500/30 bg-red-500/10 px-3 py-2 text-xs">
        <span className="text-red-500">{partialRows ? "Sorgu hata verdi. Görünen satırlar kısmi sonuç olabilir." : "Sorgu hata verdi."}</span>
        <button type="button" className="font-semibold text-red-500 underline" onClick={() => setActiveTab("messages")}>Hata mesajını göster</button>
      </div>}
      <ResultGrids key={lastResult.version} result={result} search={deferredSearch} controls={activeTab === "results" ? controls : null} />
    </div>
    {activeTab === "messages" ? <div role={failed ? "alert" : "status"} className="min-h-0 flex-1 overflow-auto p-4 text-xs">
      {failed && <p className="mb-2 font-semibold text-red-500">Sorgu başarısız oldu</p>}
      <pre className="whitespace-pre-wrap break-words font-mono">{result.message}</pre>
      {failed && partialRows > 0 && <p className="mt-3 text-muted">{partialRows.toLocaleString("tr-TR")} satır hata öncesinde alındı. Sonuçlar sekmesinde inceleyebilirsiniz.</p>}
    </div> : activeTab === "plan" ? <ExecutionPlan /> : null}
  </section>;
}
