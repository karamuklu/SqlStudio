export interface HistoryQuery {
  id: string;
  title: string;
  database?: string;
  content: string;
}

export interface QueryVersion {
  id: string;
  queryId: string;
  title: string;
  database?: string;
  savedAt: number;
  content: string;
}

const storageKey = "sqlstudio.query-history.v1";
const sessionId = crypto.randomUUID();
const pending = new Map<string, { timer: number; query: HistoryQuery }>();

export function historyId(tabId: string) {
  return sessionId + "/" + tabId;
}

export function readQueryHistory(): QueryVersion[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
    if (!Array.isArray(stored)) return [];
    return stored.filter((item): item is QueryVersion => item && typeof item.id === "string"
      && typeof item.queryId === "string" && typeof item.content === "string"
      && typeof item.savedAt === "number" && typeof item.title === "string");
  } catch {
    return [];
  }
}

export function saveQueryVersion(query: HistoryQuery): boolean {
  const scheduled = pending.get(query.id);
  if (scheduled) window.clearTimeout(scheduled.timer);
  pending.delete(query.id);
  if (!query.content.trim()) return true;
  const history = readQueryHistory();
  const queryId = historyId(query.id);
  if (history.find((version) => version.queryId === queryId)?.content === query.content) return true;
  const version: QueryVersion = { id: crypto.randomUUID(), queryId, title: query.title,
    database: query.database, savedAt: Date.now(), content: query.content };
  try {
    let size = 0;
    const versions = [version, ...history].slice(0, 100).filter((item) => {
      size += item.content.length;
      return size <= 1_500_000;
    });
    if (!versions.length) return false;
    localStorage.setItem(storageKey, JSON.stringify(versions));
    return true;
  } catch {
    return false;
  }
}

export function scheduleQueryVersion(query: HistoryQuery) {
  if (typeof window === "undefined") return;
  const existing = pending.get(query.id);
  if (existing) window.clearTimeout(existing.timer);
  const timer = window.setTimeout(() => saveQueryVersion(query), 2000);
  pending.set(query.id, { timer, query });
}

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => {
    for (const item of pending.values()) saveQueryVersion(item.query);
  });
}
