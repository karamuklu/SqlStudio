import type { Monaco } from "@monaco-editor/react";
import type { editor as monacoEditor } from "monaco-editor";
import { formatSqlIdentifier, resolveCompletionColumns, sqlStatementAt } from "../../lib/sql-language";

export function attachColumnPicker(editor: monacoEditor.IStandaloneCodeEditor, monaco: Monaco) {
  let close: (() => void) | undefined;
  let generation = 0;
  let applying = false;

  const dismiss = () => {
    generation++;
    close?.();
    close = undefined;
  };

  async function open() {
    dismiss();
    const model = editor.getModel();
    const position = editor.getPosition();
    if (!model || !position || !editor.getSelection()?.isEmpty()) return;
    const offset = model.getOffsetAt(position);
    const statement = sqlStatementAt(model.getValue(), offset);
    const preceding = model.getValue().slice(statement.start, offset);
    const match = preceding.match(/(?:^|[^\p{L}\p{N}_])([\p{L}_][\p{L}\p{M}\p{N}_$#]*|\[(?:[^\]\r\n]|\]\])+\])\.[ \t]*$/u);
    if (!match || !/^[\s]*SELECT\b/i.test(preceding) || /\b(?:FROM|INTO)\b/i.test(preceding)) return;
    const alias = match[1];
    const startOffset = offset - match[0].length + match[0].indexOf(alias);
    const originalPrefix = model.getValue().slice(startOffset, offset);
    const version = model.getVersionId();
    const request = generation;
    const { columns } = await resolveCompletionColumns(model.getValue(), alias, undefined, offset);
    if (!columns.length || request !== generation || editor.getModel() !== model || model.getVersionId() !== version) return;

    const node = document.createElement("section");
    node.className = "w-64 rounded border border-border bg-panel p-2 text-xs text-foreground shadow-lg";
    node.setAttribute("aria-label", "Sorguya sütun ekle");
    const search = document.createElement("input");
    search.type = "search";
    search.placeholder = "Sütun ara";
    search.setAttribute("aria-label", "Sütun ara");
    search.className = "mb-1 w-full rounded border border-border bg-background px-2 py-1";
    const list = document.createElement("div");
    list.className = "max-h-48 overflow-y-auto overscroll-contain";
    // Monaco handles wheel events on the editor surface. Let the list scroll itself.
    list.addEventListener("wheel", (event) => event.stopPropagation(), { passive: true });
    const selected = new Set<string>();
    let endOffset = offset;

    for (const column of columns) {
      const label = document.createElement("label");
      label.className = "flex cursor-pointer items-center gap-2 rounded px-2 py-1 hover:bg-elevated";
      const box = document.createElement("input");
      box.type = "checkbox";
      label.append(box, document.createTextNode(column));
      list.append(label);
      box.addEventListener("change", () => {
        if (box.checked) selected.add(column);
        else selected.delete(column);
        const text = selected.size
          ? Array.from(selected, (name) => alias + "." + formatSqlIdentifier(name) + ", ").join("")
          : originalPrefix;
        applying = true;
        editor.pushUndoStop();
        const applied = editor.executeEdits("sqlstudio.column-picker", [{
          range: monaco.Range.fromPositions(model.getPositionAt(startOffset), model.getPositionAt(endOffset)),
          text,
        }]);
        editor.pushUndoStop();
        if (applied) {
          endOffset = startOffset + text.length;
          editor.setPosition(model.getPositionAt(endOffset));
        }
        applying = false;
      });
      search.addEventListener("input", () => { label.style.display = column.toLowerCase().includes(search.value.trim().toLowerCase()) ? "" : "none"; });
    }
    node.append(search, list);
    node.addEventListener("keydown", (event) => {
      event.stopPropagation();
      if (event.key === "Escape") {
        dismiss();
        editor.focus();
      }
    });
    const widget: monacoEditor.IContentWidget = {
      allowEditorOverflow: true,
      getId: () => "sqlstudio.column-picker",
      getDomNode: () => node,
      getPosition: () => ({ position: model.getPositionAt(startOffset), preference: [monaco.editor.ContentWidgetPositionPreference.BELOW, monaco.editor.ContentWidgetPositionPreference.ABOVE] }),
    };
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !node.contains(event.target)) dismiss();
    };
    close = () => {
      editor.removeContentWidget(widget);
      document.removeEventListener("pointerdown", outside, true);
    };
    editor.trigger("sqlstudio.column-picker", "hideSuggestWidget", null);
    editor.addContentWidget(widget);
    document.addEventListener("pointerdown", outside, true);
  }

  editor.onDidChangeCursorSelection(() => { if (!applying) dismiss(); });
  editor.onDidChangeModel(() => dismiss());
  editor.onDidChangeModelContent((event) => {
    if (applying) return;
    dismiss();
    if (!event.isUndoing && !event.isRedoing && event.changes.length === 1 && event.changes[0].text === ".") {
      queueMicrotask(() => void open());
    }
  });
  editor.addAction({
    id: "sqlstudio.select-columns",
    label: "Sorguya sütun ekle",
    keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.Space],
    run: open,
  });
  editor.onDidDispose(dismiss);
}
