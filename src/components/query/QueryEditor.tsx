import { useRef } from "react";
import Editor, { type BeforeMount, type OnMount } from "@monaco-editor/react";
import { automaticTableAlias, canAppendNoLock, configureSqlMetadata, definitionTargetAtOffset, registerSqlCompletionProvider, registerSqlParameterHints, resolveCompletionColumns, sqlParameterTarget, sqlStatementAt, tableAliasSuffix } from "../../lib/sql-language";
import { toSqlInList } from "../../lib/sql-in-list";
import { sqlDiagnostics, sqlNameDiagnostics } from "../../lib/sql-diagnostics";
import { saveQueryVersion } from "../../lib/query-history";
import { attachColumnPicker } from "./ColumnPicker";
import { connectionApi } from "../../lib/connection-api";
import { expandSqlSnippet, readSqlSnippets, validSnippetTrigger } from "../../lib/sql-snippets";
import type { ConnectionRequest } from "../../types/connections";
import { objectChildrenKey, useStudioStore } from "../../store/studio-store";

let sqlLanguageConfigured = false;
let attachSqlParameterHints: ReturnType<typeof registerSqlParameterHints> | undefined;
const parameterCache = new WeakMap<ConnectionRequest, Map<string, Promise<string[]>>>();
const columnCache = new WeakMap<ConnectionRequest, Map<string, Promise<string[]>>>();

const configureMonaco: BeforeMount = (monaco) => {
  monaco.editor.defineTheme("sqlstudio-dark", {
    base: "vs-dark",
    inherit: true,
    rules: [
      { token: "keyword.sql", foreground: "8B5CF6", fontStyle: "bold" },
      { token: "comment", foreground: "64748B", fontStyle: "italic" },
      { token: "string.sql", foreground: "7DD3FC" },
      { token: "number", foreground: "F59E0B" },
    ],
    colors: {
      "editor.background": "#141922",
      "editorLineNumber.foreground": "#61708a",
      "editorLineNumber.activeForeground": "#dbeafe",
      "editor.selectionBackground": "#315d9e66",
      "editorIndentGuide.background1": "#273041",
      "minimap.background": "#141922",
    },
  });
  monaco.editor.defineTheme("sqlstudio-light", {
    base: "vs",
    inherit: true,
    rules: [
      { token: "keyword.sql", foreground: "6D28D9", fontStyle: "bold" },
      { token: "comment", foreground: "64748B", fontStyle: "italic" },
      { token: "string.sql", foreground: "0369A1" },
    ],
    colors: { "editor.background": "#F8FAFC", "minimap.background": "#F8FAFC" },
  });
  if (!sqlLanguageConfigured) {
    registerSqlCompletionProvider(monaco, () => useStudioStore.getState().autoNolock);
    attachSqlParameterHints = registerSqlParameterHints(monaco, async (name) => {
      const { activeConnectionRequest: request, activeDatabase, databaseObjects } = useStudioStore.getState();
      const target = sqlParameterTarget(activeDatabase, name);
      if (!request || !target?.database) return [];
      const { database, identifier } = target;
      if (!identifier.includes(".") && databaseObjects[database]
        && !databaseObjects[database].some((object) => (object.kind === "function" || object.kind === "procedure")
          && ("[" + object.name.replaceAll("]", "]]") + "]").toUpperCase() === identifier.toUpperCase())) return [];
      let cached = parameterCache.get(request);
      if (!cached) {
        cached = new Map();
        parameterCache.set(request, cached);
      }
      const entries = cached;
      const cacheKey = JSON.stringify([database, identifier]);
      let pending = entries.get(cacheKey);
      if (!pending) {
        pending = connectionApi.functionParameters(request, database, identifier).catch(() => {
          entries.delete(cacheKey);
          return [];
        });
        const oldest = entries.keys().next().value;
        if (entries.size >= 128 && oldest !== undefined) entries.delete(oldest);
        entries.set(cacheKey, pending);
      }
      return pending;
    });
    sqlLanguageConfigured = true;
  }
};

export function QueryEditor() {
  const editorRef = useRef<Parameters<OnMount>[0] | null>(null);
  const theme = useStudioStore((state) => state.theme);
  const activeTabId = useStudioStore((state) => state.activeQueryTab);
  const activeTab = useStudioStore((state) => state.queryTabs.find((tab) => tab.id === state.activeQueryTab));
  const updateQueryContent = useStudioStore((state) => state.updateQueryContent);
  const runActiveQuery = useStudioStore((state) => state.runActiveQuery);
  configureSqlMetadata(
    () => {
      const state = useStudioStore.getState();
      return (state.databaseObjects[state.activeDatabase] ?? [])
        .filter((object) => object.kind === "table" || object.kind === "view" || object.kind === "procedure" || object.kind === "function")
        .map((object) => {
          const children = state.objectChildren[objectChildrenKey(state.activeDatabase, object.schema, object.name)] ?? [];
          return { schema: object.schema, name: object.name, kind: object.kind as "table" | "view" | "procedure" | "function", columns: children.filter((child) => child.kind === "column").map((child) => child.name) };
        });
    },
    async (object) => {
      const state = useStudioStore.getState();
      const request = state.activeConnectionRequest;
      if (!request) return [];
      const database = state.activeDatabase;
      const identifier = [object.schema, object.name].filter(Boolean)
        .map((part) => "[" + part.replaceAll("]", "]]") + "]").join(".");
      const cache = columnCache.get(request) ?? new Map<string, Promise<string[]>>();
      columnCache.set(request, cache);
      const key = JSON.stringify([database, identifier]);
      const cached = cache.get(key);
      if (cached) return cached;
      const pending = connectionApi.completionColumns(request, database, identifier).then((columns) => {
        if (!columns.length) cache.delete(key);
        return columns;
      }, () => {
        cache.delete(key);
        return [];
      });
      cache.set(key, pending);
      return pending;
    },
  );
  const handleMount: OnMount = (editor, monaco) => {
    editorRef.current = editor;
    attachSqlParameterHints?.(editor, (refresh) => ({
      dispose: useStudioStore.subscribe((state, previous) => {
        if (state.activeConnectionRequest !== previous.activeConnectionRequest
          || state.activeDatabase !== previous.activeDatabase
          || state.databaseObjects !== previous.databaseObjects) {
          if (state.activeConnectionRequest) parameterCache.delete(state.activeConnectionRequest);
          refresh();
        }
      }),
    }));
    const updateMinimap = () => {
      const { minimapMode } = useStudioStore.getState();
      const enabled = minimapMode === "always"
        || (minimapMode === "auto" && editor.getContentHeight() > editor.getLayoutInfo().height);
      if (editor.getOption(monaco.editor.EditorOption.minimap).enabled !== enabled) {
        editor.updateOptions({ minimap: { enabled } });
      }
    };
    editor.onDidContentSizeChange(updateMinimap);
    editor.onDidLayoutChange(updateMinimap);
    const unsubscribeMinimap = useStudioStore.subscribe((state, previous) => {
      if (state.minimapMode !== previous.minimapMode) updateMinimap();
    });
    editor.onDidDispose(unsubscribeMinimap);
    updateMinimap();
    let validationTimer: number | undefined;
    let validationRevision = 0;
    const validate = () => {
      const revision = ++validationRevision;
      window.clearTimeout(validationTimer);
      const model = editor.getModel();
      if (!model) return;
      monaco.editor.setModelMarkers(model, "sqlstudio-names", []);
      const markers = (issues: ReturnType<typeof sqlDiagnostics>) => issues.map((issue) => {
        const start = model.getPositionAt(issue.offset);
        const end = model.getPositionAt(issue.offset + issue.length);
        return { message: issue.message, severity: monaco.MarkerSeverity.Error,
          startLineNumber: start.lineNumber, startColumn: start.column, endLineNumber: end.lineNumber, endColumn: end.column };
      });
      validationTimer = window.setTimeout(() => {
        const version = model.getVersionId();
        const sql = model.getValue();
        monaco.editor.setModelMarkers(model, "sqlstudio-syntax", markers(sqlDiagnostics(sql)));
        void sqlNameDiagnostics(sql, async (statement, alias) => {
          if (revision !== validationRevision) return [];
          return (await resolveCompletionColumns(statement, alias)).columns;
        }).then((issues) => {
          if (revision !== validationRevision || model.isDisposed() || editor.getModel() !== model || model.getVersionId() !== version) return;
          monaco.editor.setModelMarkers(model, "sqlstudio-names", markers(issues));
        }).catch(() => { /* unavailable metadata should not mark valid SQL */ });
      }, 350);
    };
    editor.onDidChangeModelContent(validate);
    editor.onDidChangeModel(validate);
    const unsubscribeValidation = useStudioStore.subscribe((state, previous) => {
      if (state.activeConnectionRequest !== previous.activeConnectionRequest
        || state.activeDatabase !== previous.activeDatabase
        || state.databaseObjects[state.activeDatabase] !== previous.databaseObjects[state.activeDatabase]
        || state.objectChildren !== previous.objectChildren) validate();
    });
    editor.onDidDispose(() => {
      validationRevision++;
      window.clearTimeout(validationTimer);
      unsubscribeValidation();
    });
    validate();
    editor.addAction({
      id: "sqlstudio.format-sql",
      label: "SQL biçimlendir",
      contextMenuGroupId: "1_modification",
      async run() {
        const model = editor.getModel();
        const selection = editor.getSelection();
        if (!model || !selection || editor.getOption(monaco.editor.EditorOption.readOnly)) return;
        const range = selection.isEmpty() ? model.getFullModelRange() : selection;
        const original = model.getValueInRange(range);
        if (!original.trim()) return;
        const version = model.getVersionId();
        try {
          const { format } = await import("sql-formatter");
          const formatted = format(original, { language: "transactsql", tabWidth: 4, keywordCase: "upper" });
          if (editor.getModel() !== model || model.getVersionId() !== version) return;
          const state = useStudioStore.getState();
          if (original === formatted) {
            useStudioStore.setState({ statusMessage: /^\s*--/.test(original) && !/[\r\n]/.test(original)
              ? "Metin tek satır yorum olarak görünüyor. SQL'i yorumdan ayıran satır sonunu ekleyin."
              : "SQL zaten biçimlendirilmiş." });
            return;
          }
          const tab = state.queryTabs.find((item) => item.id === state.activeQueryTab);
          if (tab) saveQueryVersion({ ...tab, content: model.getValue() });
          editor.pushUndoStop();
          editor.executeEdits("sqlstudio.format-sql", [{ range, text: formatted }]);
          editor.pushUndoStop();
          useStudioStore.setState({ statusMessage: "SQL biçimlendirildi." });
        } catch {
          useStudioStore.setState({ statusMessage: "SQL biçimlendirilemedi. Sorgunun yazımını kontrol edin." });
        }
      },
    });
    for (const [mode, label] of [["text", "Seçimi metin IN listesine dönüştür"], ["value", "Seçimi ham IN listesine dönüştür"]] as const) {
      editor.addAction({
        id: "sqlstudio.in-list." + mode,
        label,
        contextMenuGroupId: "1_modification",
        run() {
          const model = editor.getModel();
          const range = editor.getSelection();
          if (!model || !range || editor.getOption(monaco.editor.EditorOption.readOnly)) return;
          try {
            const original = model.getValueInRange(range);
            const text = toSqlInList(original, mode);
            if (text === original) return;
            editor.pushUndoStop();
            editor.executeEdits("sqlstudio.in-list", [{ range, text }]);
            editor.pushUndoStop();
            useStudioStore.setState({ statusMessage: "IN listesi oluşturuldu." });
          } catch (error) {
            useStudioStore.setState({ statusMessage: error instanceof Error ? error.message : String(error) });
          }
        },
      });
    }
    attachColumnPicker(editor, monaco);
    editor.onKeyDown((event) => {
      if (event.keyCode !== monaco.KeyCode.Enter || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.browserEvent.isComposing) return;
      const model = editor.getModel();
      const selection = editor.getSelection();
      if (!model || !selection?.isEmpty() || editor.getSelections()?.length !== 1) return;
      const lineNumber = selection.startLineNumber;
      const line = model.getLineContent(lineNumber);
      if (!validSnippetTrigger(line.trim()) || selection.startColumn !== model.getLineMaxColumn(lineNumber)) return;
      let expansion: string | undefined;
      try { expansion = expandSqlSnippet(line, readSqlSnippets()); } catch { return; }
      if (!expansion) return;
      event.preventDefault();
      event.stopPropagation();
      editor.pushUndoStop();
      editor.executeEdits("sql-snippet", [{
        range: new monaco.Range(lineNumber, 1, lineNumber, model.getLineMaxColumn(lineNumber)),
        text: expansion,
        forceMoveMarkers: true,
      }]);
      editor.pushUndoStop();
      editor.trigger("sql-snippet", "hideSuggestWidget", null);
    });
    editor.onDidChangeModel(() => useStudioStore.setState({ editorSelection: undefined }));
    const selectedSql = () => {
      const selection = editor.getSelection();
      return selection && !selection.isEmpty() ? editor.getModel()?.getValueInRange(selection) ?? "" : "";
    };
    editor.onDidChangeCursorSelection(() => {
      const state = useStudioStore.getState();
      const sql = selectedSql();
      if (sql) useStudioStore.setState({ editorSelection: { tabId: state.activeQueryTab, sql } });
      else if (state.editorSelection) useStudioStore.setState({ editorSelection: undefined });
    });
    let applyingAlias = false;
    editor.onDidChangeModelContent((event) => {
      if (applyingAlias || event.isUndoing || event.isRedoing || event.changes.length !== 1 || event.changes[0].text !== " ") return;
      const model = editor.getModel();
      if (!model) return;
      const position = model.getPositionAt(event.changes[0].rangeOffset + 1);
      const sqlBeforeCursor = model.getValue().slice(0, model.getOffsetAt(position));
      const alias = automaticTableAlias(sqlBeforeCursor);
      if (!alias) return;
      const afterCursor = model.getValue().slice(model.getOffsetAt(position));
      const suffix = tableAliasSuffix(alias, useStudioStore.getState().autoNolock && canAppendNoLock(sqlBeforeCursor, afterCursor));
      applyingAlias = true;
      editor.executeEdits("automatic-table-alias", [{
        range: new monaco.Range(position.lineNumber, position.column, position.lineNumber, position.column),
        text: suffix,
        forceMoveMarkers: true,
      }]);
      editor.setPosition({ lineNumber: position.lineNumber, column: position.column + suffix.length });
      editor.trigger("automatic-table-alias", "hideSuggestWidget", null);
      applyingAlias = false;
    });
    editor.addAction({
      id: "sqlstudio.execute-query",
      label: "Sorguyu çalıştır",
      keybindings: [monaco.KeyCode.F5],
      run: () => runActiveQuery(selectedSql()),
    });
    editor.addAction({
      id: "sqlstudio.execute-statement",
      label: "İmleçteki sorguyu çalıştır",
      keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter],
      run: () => {
        const model = editor.getModel();
        const selection = editor.getSelection();
        if (!model || !selection) return;
        if (!selection.isEmpty()) {
          const sql = selectedSql();
          if (sql.trim()) return runActiveQuery(sql);
          return;
        }
        const offset = model.getOffsetAt(selection.getPosition());
        const statement = sqlStatementAt(model.getValue(), offset);
        if (!statement.sql) return;
        const start = model.getPositionAt(statement.start);
        const end = model.getPositionAt(statement.end);
        editor.setSelection(new monaco.Range(start.lineNumber, start.column, end.lineNumber, end.column));
        return runActiveQuery(statement.sql);
      },
    });
    editor.addAction({
      id: "sqlstudio.open-object-definition",
      label: "Go to SQL object definition",
      keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyB],
      contextMenuGroupId: "navigation",
      run: () => {
        const model = editor.getModel();
        const position = editor.getPosition();
        if (!model || !position) return;
        const identifier = definitionTargetAtOffset(model.getValue(), model.getOffsetAt(position));
        if (identifier) void useStudioStore.getState().openObjectDefinition(identifier);
        else useStudioStore.setState({ statusMessage: "İmleci prosedür, fonksiyon, view veya trigger adının üzerine getirin" });
      },
    });
  };

  return (
    <section className="min-h-0 bg-background" onKeyDownCapture={(event) => {
      if (!(event.ctrlKey || event.metaKey) || !event.altKey || event.shiftKey || event.repeat
        || event.nativeEvent.isComposing || event.code !== "KeyL") return;
      const action = editorRef.current?.getAction("sqlstudio.format-sql");
      if (!action) return;
      event.preventDefault();
      event.stopPropagation();
      void action.run();
    }}>
      <Editor
        beforeMount={configureMonaco}
        onMount={handleMount}
        language="sql"
        value={activeTab?.content ?? ""}
        onChange={(value) => { if (activeTabId) updateQueryContent(activeTabId, value ?? ""); }}
        path={activeTabId || "empty-query"}
        theme={theme === "dark" ? "sqlstudio-dark" : "sqlstudio-light"}
        options={{
          automaticLayout: true,
          readOnly: !activeTab,
          fontFamily: "Cascadia Code, Consolas, monospace",
          fontSize: 13,
          lineHeight: 20,
          minimap: { scale: 1, showSlider: "mouseover" },
          padding: { top: 10 },
          scrollBeyondLastLine: false,
          smoothScrolling: true,
          folding: true,
          wordWrap: "off",
          renderLineHighlight: "none",
          unicodeHighlight: {
            invisibleCharacters: false,
            allowedLocales: { tr: true },
          },
          overviewRulerBorder: false,
          quickSuggestions: { other: true, comments: false, strings: false },
          suggestOnTriggerCharacters: true,
          wordBasedSuggestions: "off",
          tabCompletion: "on",
        }}
      />
    </section>
  );
}
