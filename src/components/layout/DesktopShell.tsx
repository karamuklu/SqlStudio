import { useEffect, useRef, useState } from "react";
import { PanelLeft } from "lucide-react";
import { ObjectExplorer } from "../object-tree/ObjectExplorer";
import { QueryEditor } from "../query/QueryEditor";
import { QueryTabs } from "../query/QueryTabs";
import { ResultsPanel } from "../results/ResultsPanel";
import { useStudioStore } from "../../store/studio-store";
import { StatusBar } from "./StatusBar";
import { Toolbar } from "./Toolbar";

export function DesktopShell() {
  const [explorerOpen, setExplorerOpen] = useState(true);
  const shellRef = useRef<HTMLDivElement>(null);
  const explorerWidth = useStudioStore((state) => state.explorerWidth);
  const resultsHeight = useStudioStore((state) => state.resultsHeight);
  const resultsVisible = useStudioStore((state) => state.resultsVisible);
  const toggleResultsVisibility = useStudioStore((state) => state.toggleResultsVisibility);
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== "r") return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) toggleResultsVisibility();
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [toggleResultsVisibility]);
  const setExplorerWidth = useStudioStore((state) => state.setExplorerWidth);
  const setResultsHeight = useStudioStore((state) => state.setResultsHeight);

  const startHorizontalResize = (event: React.PointerEvent) => {
    const handle = event.currentTarget;
    document.body.classList.add("is-resizing");
    const startX = event.clientX;
    const startWidth = explorerWidth;
    const onMove = (moveEvent: PointerEvent) => setExplorerWidth(startWidth + moveEvent.clientX - startX);
    const onStop = () => {
      document.body.classList.remove("is-resizing");
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onStop);
    };
    handle.setPointerCapture(event.pointerId);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onStop, { once: true });
  };

  const resultsDrag = useRef<{ startY: number; height: number; maxHeight: number }>();
  const resizeResults = (handle: HTMLElement, delta: number) => {
    const container = handle.parentElement;
    if (!container) return;
    const height = container.getBoundingClientRect().bottom - handle.getBoundingClientRect().bottom;
    setResultsHeight(Math.min(container.clientHeight - 112, height + delta));
  };

  return (
    <div ref={shellRef} className="grid h-screen min-h-[620px] min-w-0 grid-cols-1 grid-rows-[42px_minmax(0,1fr)_22px] overflow-hidden bg-background text-foreground">
      <div className="flex min-w-0 items-stretch">
        <button type="button" aria-label={explorerOpen ? "Nesne gezginini gizle" : "Nesne gezginini göster"}
          title={explorerOpen ? "Nesne gezginini gizle" : "Nesne gezginini göster"}
          aria-expanded={explorerOpen} aria-controls="database-explorer"
          onClick={() => setExplorerOpen((open) => !open)}
          className="shrink-0 border-b border-r border-border bg-panel px-2 text-muted hover:bg-elevated hover:text-foreground">
          <PanelLeft className="h-4 w-4" />
        </button>
        <div className="grid min-w-0 flex-1"><Toolbar /></div>
      </div>
      <div className="grid min-h-0" style={{ gridTemplateColumns: explorerOpen ? `${explorerWidth}px 4px minmax(0, 1fr)` : "0 0 minmax(0, 1fr)" }}>
        <div id="database-explorer" className={explorerOpen ? "flex min-h-0 min-w-0 flex-col [&>aside]:flex-1" : "hidden"}><ObjectExplorer /></div>
        <div role="separator" aria-orientation="vertical" aria-label="Nesne gezgini genişliği" className={explorerOpen ? "resize-handle resize-handle-x" : "invisible"} onPointerDown={startHorizontalResize} />
        <main className="col-start-3 row-start-1 grid min-h-0 min-w-0 grid-cols-1 grid-rows-[36px_minmax(0,1fr)]">
          <QueryTabs />
          <div className="grid min-h-0 min-w-0 grid-cols-1" style={{ gridTemplateRows: resultsVisible ? `minmax(104px, 1fr) 8px min(${resultsHeight}px, calc(100% - 112px))` : "minmax(0, 1fr)" }}>
            <QueryEditor />
            <div role="separator" tabIndex={0} aria-orientation="horizontal" aria-label="Sonuç paneli yüksekliği"
              className={resultsVisible ? "resize-handle resize-handle-y relative z-10 touch-none select-none focus-visible:bg-accent" : "hidden"}
              onPointerDown={(event) => {
                if (!event.isPrimary || event.button !== 0) return;
                const handle = event.currentTarget;
                const container = handle.parentElement;
                if (!container) return;
                resultsDrag.current = {
                  startY: event.clientY,
                  height: container.getBoundingClientRect().bottom - handle.getBoundingClientRect().bottom,
                  maxHeight: container.clientHeight - 112,
                };
                handle.setPointerCapture(event.pointerId);
              }}
              onPointerMove={(event) => {
                const drag = resultsDrag.current;
                if (!drag || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
                setResultsHeight(Math.min(drag.maxHeight, drag.height + drag.startY - event.clientY));
              }}
              onLostPointerCapture={() => { resultsDrag.current = undefined; }}
              onKeyDown={(event) => {
                if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
                event.preventDefault();
                resizeResults(event.currentTarget, event.key === "ArrowUp" ? 24 : -24);
              }} />
            <div className={resultsVisible ? "grid min-h-0 min-w-0" : "hidden"}><ResultsPanel /></div>
          </div>
        </main>
      </div>
      <StatusBar />
    </div>
  );
}
