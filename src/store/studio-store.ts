import { create } from "zustand";
import { saveQueryVersion, scheduleQueryVersion } from "../lib/query-history";
import { connectionApi } from "../lib/connection-api";
import { asAlterDefinition } from "../lib/sql-language";
import type { ConnectionRequest, DatabaseObject, QueryExecutionResult } from "../types/connections";

type Theme = "light" | "dark";
type MinimapMode = "auto" | "always" | "off";

const autoNolockKey = "sqlstudio:auto-nolock";
const minimapKey = "sqlstudio:minimap-mode";
function loadMinimapMode(): MinimapMode {
  const mode = localStorage.getItem(minimapKey);
  return mode === "always" || mode === "off" ? mode : "auto";
}

export interface QueryTab {
  id: string;
  title: string;
  content: string;
  dirty: boolean;
  database?: string;
  connectionId?: string;
  plan?: { xml: string[]; message?: string };
}

const emptyResult: QueryExecutionResult = { resultSets: [], succeeded: false, durationMs: 0, message: "Henüz sorgu çalıştırılmadı." };

interface StudioState {
  theme: Theme;
  autoNolock: boolean;
  setAutoNolock: (enabled: boolean) => void;
  minimapMode: MinimapMode;
  setMinimapMode: (mode: MinimapMode) => void;
  gridFontSize: number;
  setGridFontSize: (size: number) => void;
  explorerWidth: number;
  resultsHeight: number;
  resultsVisible: boolean;
  toggleResultsVisibility: () => void;
  activeQueryTab: string;
  queryTabs: QueryTab[];
  nextQueryNumber: number;
  activeResultTab: "results" | "messages" | "plan";
  statusMessage: string;
  connectionManagerOpen: boolean;
  activeConnectionName: string;
  activeConnectionEnvironment: string;
  activeDatabase: string;
  availableDatabases: string[];
  visibleDatabaseSelection: string[] | null;
  setVisibleDatabaseSelection: (selection: string[] | null) => boolean;
  activeConnectionRequest: ConnectionRequest | null;
  databaseObjects: Record<string, DatabaseObject[]>;
  objectChildren: Record<string, DatabaseObject[]>;
  explorerErrors: Record<string, string>;
  explorerLoadingDatabases: string[];
  explorerLoadingObjects: string[];
  queryRunning: boolean;
  queryResult: QueryExecutionResult;
  toggleTheme: () => void;
  setExplorerWidth: (width: number) => void;
  setResultsHeight: (height: number) => void;
  setActiveQueryTab: (tab: string) => void;
  addQueryTab: () => void;
  openGeneratedScript: (request: ConnectionRequest, database: string, title: string, sql: string) => boolean;
  closeQueryTab: (id: string) => void;
  updateQueryContent: (id: string, content: string) => void;
  setActiveResultTab: (tab: StudioState["activeResultTab"]) => void;
  showPhaseOneMessage: (feature: string) => void;
  openConnectionManager: () => void;
  closeConnectionManager: () => void;
  activateConnection: (request: ConnectionRequest, databases: string[], openQuery?: boolean) => Promise<void>;
  setActiveDatabase: (database: string) => Promise<void>;
  loadDatabaseObjects: (database: string, force?: boolean) => Promise<void>;
  loadObjectChildren: (database: string, schema: string, objectName: string, force?: boolean) => Promise<DatabaseObject[]>;
  openObjectDefinition: (identifier: string, database?: string) => Promise<void>;
  refreshExplorer: () => Promise<void>;
  showExecutionPlan: () => Promise<void>;
  runActiveQuery: (selection?: string) => Promise<void>;
  editorSelection?: { tabId: string; sql: string };
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);
const errorMessage = (error: unknown) => String(error).replace(/^Error:\s*/, "");
export const objectChildrenKey = (database: string, schema: string, objectName: string) => `${database}\u0000${schema}\u0000${objectName}`;
const databaseSelectionKey = (id: string) => "sqlstudio.explorer.databases." + id;

function readDatabaseSelection(id: string): string[] | null {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(databaseSelectionKey(id)) ?? "null");
    return Array.isArray(stored) && stored.every((name) => typeof name === "string") ? stored : null;
  } catch {
    return null;
  }
}

export const useStudioStore = create<StudioState>((set, get) => ({
  theme: "light",
  explorerWidth: 248,
  resultsHeight: 360,
  resultsVisible: true,
  toggleResultsVisibility: () => set((state) => ({ resultsVisible: !state.resultsVisible })),
  activeQueryTab: "query-1",
  queryTabs: [{ id: "query-1", title: "Sorgu 1.sql", content: "", dirty: false }],
  nextQueryNumber: 2,
  activeResultTab: "results",
  statusMessage: "Bağlantı seçin",
  connectionManagerOpen: false,
  activeConnectionName: "Bağlantı seç",
  activeConnectionEnvironment: "development",
  activeDatabase: "master",
  availableDatabases: [],
  visibleDatabaseSelection: null,
  setVisibleDatabaseSelection: (visibleDatabaseSelection) => {
    const profile = get().activeConnectionRequest?.profile;
    if (!profile) return false;
    set({ visibleDatabaseSelection });
    try {
      localStorage.setItem(databaseSelectionKey(profile.id), JSON.stringify(visibleDatabaseSelection));
      return true;
    } catch {
      return false;
    }
  },
  activeConnectionRequest: null,
  databaseObjects: {},
  objectChildren: {},
  explorerErrors: {},
  explorerLoadingDatabases: [],
  explorerLoadingObjects: [],
  queryRunning: false,
  queryResult: emptyResult,
  autoNolock: localStorage.getItem(autoNolockKey) !== "false",
  setAutoNolock: (autoNolock) => {
    localStorage.setItem(autoNolockKey, String(autoNolock));
    set({ autoNolock });
  },
  minimapMode: loadMinimapMode(),
  setMinimapMode: (minimapMode) => {
    localStorage.setItem(minimapKey, minimapMode);
    set({ minimapMode });
  },
  gridFontSize: clamp(Number(localStorage.getItem("sqlstudio:grid-font-size")) || 11, 9, 24),
  setGridFontSize: (size) => {
    const gridFontSize = clamp(size, 9, 24);
    localStorage.setItem("sqlstudio:grid-font-size", String(gridFontSize));
    set({ gridFontSize });
  },
  toggleTheme: () => set((state) => ({ theme: state.theme === "dark" ? "light" : "dark" })),
  setExplorerWidth: (width) => set({ explorerWidth: clamp(width, 190, 440) }),
  setResultsHeight: (height) => set({ resultsHeight: Math.max(120, height) }),
  setActiveQueryTab: (activeQueryTab) => {
    const state = get();
    const tab = state.queryTabs.find((item) => item.id === activeQueryTab);
    set({ activeQueryTab, editorSelection: undefined });
    if (tab && !tab.connectionId && state.activeConnectionRequest) {
      void get().setActiveDatabase(state.activeDatabase);
    } else if (tab?.database && tab.connectionId === state.activeConnectionRequest?.profile.id) {
      set({ activeDatabase: tab.database });
      void get().loadDatabaseObjects(tab.database);
    }
  },
  addQueryTab: () => set((state) => {
    const id = `query-${state.nextQueryNumber}`;
    return { queryTabs: [...state.queryTabs, { id, title: `Sorgu ${state.nextQueryNumber}.sql`, content: "", dirty: false, database: state.activeConnectionRequest ? state.activeDatabase : undefined, connectionId: state.activeConnectionRequest?.profile.id }], activeQueryTab: id, nextQueryNumber: state.nextQueryNumber + 1 };
  }),
  openGeneratedScript: (request, database, title, sql) => {
    if (get().activeConnectionRequest !== request || !database || !sql.trim()) return false;
    const id = "generated-" + crypto.randomUUID();
    set((state) => ({
      queryTabs: [...state.queryTabs, { id, title, content: sql, dirty: false, database, connectionId: request.profile.id }],
      activeQueryTab: id,
      activeDatabase: database,
      editorSelection: undefined,
      statusMessage: "Değişiklik SQL’i incelemeye açıldı.",
    }));
    void get().loadDatabaseObjects(database);
    return true;
  },
  closeQueryTab: (id) => {
    const state = get();
    const index = state.queryTabs.findIndex((tab) => tab.id === id);
    const closing = state.queryTabs.find((tab) => tab.id === id);
    if (closing) saveQueryVersion(closing);
    const queryTabs = state.queryTabs.filter((tab) => tab.id !== id);
    const activeQueryTab = state.activeQueryTab === id ? (queryTabs[Math.min(index, queryTabs.length - 1)]?.id ?? "") : state.activeQueryTab;
    set({ queryTabs });
    if (state.activeQueryTab === id) get().setActiveQueryTab(activeQueryTab);
  },
  updateQueryContent: (id, content) => {
    const previous = get().queryTabs.find((tab) => tab.id === id);
    if (!previous || previous.content === content) return;
    const next = { ...previous, content, dirty: content.length > 0, plan: undefined };
    if (previous.content && !previous.dirty) saveQueryVersion(previous);
    scheduleQueryVersion(next);
    set((state) => ({ queryTabs: state.queryTabs.map((tab) => tab.id === id ? next : tab) }));
  },
  setActiveResultTab: (activeResultTab) => set({ activeResultTab }),
  showPhaseOneMessage: (feature) => set({ statusMessage: `${feature} henüz etkin değil` }),
  openConnectionManager: () => set({ connectionManagerOpen: true }),
  closeConnectionManager: () => set({ connectionManagerOpen: false }),
  activateConnection: async (request, databases, openQuery = false) => {
    const visibleDatabaseSelection = readDatabaseSelection(request.profile.id);
    const tab = get().queryTabs.find((item) => item.id === get().activeQueryTab);
    const database = (!openQuery && tab?.connectionId === request.profile.id && tab.database && (!databases.length || databases.includes(tab.database)) ? tab.database : undefined)
      || request.profile.database || databases[0] || "master";
    set({ activeConnectionName: request.profile.name, activeConnectionEnvironment: request.profile.environment, activeConnectionRequest: request, activeDatabase: database, availableDatabases: databases.length ? databases : [database], databaseObjects: {}, objectChildren: {}, explorerErrors: {}, explorerLoadingDatabases: [], explorerLoadingObjects: [], statusMessage: `${request.profile.name} bağlantısı seçildi` });
    set({ visibleDatabaseSelection });
    if (openQuery) {
      get().addQueryTab();
      await get().loadDatabaseObjects(database);
    } else if (!tab?.connectionId || tab.connectionId === request.profile.id) await get().setActiveDatabase(database);
    else await get().loadDatabaseObjects(database);
  },
  setActiveDatabase: async (activeDatabase) => {
    set((state) => ({
      activeDatabase,
      queryTabs: state.queryTabs.map((tab) => tab.id === state.activeQueryTab && state.activeConnectionRequest
        ? { ...tab, database: activeDatabase, connectionId: state.activeConnectionRequest.profile.id,
          plan: tab.database === activeDatabase && tab.connectionId === state.activeConnectionRequest.profile.id ? tab.plan : undefined }
        : tab),
      statusMessage: `${activeDatabase} aktif veritabanı olarak seçildi`,
    }));
    await get().loadDatabaseObjects(activeDatabase);
  },
  loadDatabaseObjects: async (database, force = false) => {
    const { activeConnectionRequest, databaseObjects, explorerLoadingDatabases } = get();
    if (!activeConnectionRequest || (!force && databaseObjects[database]) || explorerLoadingDatabases.includes(database)) return;
    set((state) => ({ explorerLoadingDatabases: [...state.explorerLoadingDatabases, database], statusMessage: `${database} objects are loading…` }));
    try {
      const result = await connectionApi.objects(activeConnectionRequest, database);
      set((state) => ({ databaseObjects: { ...state.databaseObjects, [result.database]: result.objects }, explorerErrors: { ...state.explorerErrors, [database]: "" }, statusMessage: `${result.database}: ${result.objects.length} objects loaded` }));
    } catch (error) {
      const message = errorMessage(error);
      set((state) => ({ explorerErrors: { ...state.explorerErrors, [database]: message }, statusMessage: `Object Explorer: ${message}` }));
    } finally {
      set((state) => ({ explorerLoadingDatabases: state.explorerLoadingDatabases.filter((name) => name !== database) }));
    }
  },
  loadObjectChildren: async (database, schema, objectName, force = false) => {
    const key = objectChildrenKey(database, schema, objectName);
    const state = get();
    if (!state.activeConnectionRequest) return [];
    if (!force && state.objectChildren[key]) return state.objectChildren[key];
    if (state.explorerLoadingObjects.includes(key)) return state.objectChildren[key] ?? [];
    set((current) => ({ explorerLoadingObjects: [...current.explorerLoadingObjects, key] }));
    try {
      const result = await connectionApi.objectChildren(state.activeConnectionRequest, database, schema, objectName);
      set((current) => ({ objectChildren: { ...current.objectChildren, [key]: result.objects }, explorerErrors: { ...current.explorerErrors, [key]: "" } }));
      return result.objects;
    } catch (error) {
      const message = errorMessage(error);
      set((current) => ({ explorerErrors: { ...current.explorerErrors, [key]: message }, statusMessage: `Object Explorer: ${message}` }));
      return [];
    } finally {
      set((current) => ({ explorerLoadingObjects: current.explorerLoadingObjects.filter((item) => item !== key) }));
    }
  },
  openObjectDefinition: async (identifier, database) => {
    const state = get();
    if (!state.activeConnectionRequest) {
      set({ statusMessage: "Tanımı açmak için önce bağlantı seçin" });
      return;
    }
    set({ statusMessage: `${identifier} tanımı açılıyor…` });
    try {
      const object = await connectionApi.objectDefinition(state.activeConnectionRequest, database ?? state.activeDatabase, identifier);
      const id = `definition-${crypto.randomUUID()}`;
      const title = `${object.schema}.${object.name}.sql`;
      set((current) => ({
        queryTabs: [...current.queryTabs, { id, title, content: asAlterDefinition(object.definition), dirty: false, database: database ?? state.activeDatabase, connectionId: state.activeConnectionRequest?.profile.id }],
        activeQueryTab: id,
        activeDatabase: database ?? state.activeDatabase,
        statusMessage: `${object.kind}: ${object.schema}.${object.name}`,
      }));
    } catch (error) {
      set({ statusMessage: errorMessage(error), resultsVisible: true, activeResultTab: "messages", queryResult: { ...emptyResult, message: errorMessage(error) } });
    }
  },
  refreshExplorer: async () => {
    const { activeConnectionRequest, activeDatabase, availableDatabases, visibleDatabaseSelection, databaseObjects } = get();
    if (!activeConnectionRequest) return;
    const visible = visibleDatabaseSelection ?? availableDatabases;
    const targets = visible.filter((database) =>
      database === activeDatabase || Object.hasOwn(databaseObjects, database));
    await Promise.all(targets.map((database) => get().loadDatabaseObjects(database, true)));
  },
  showExecutionPlan: async () => {
    const state = get();
    const tab = state.queryTabs.find((item) => item.id === state.activeQueryTab);
    if (!tab || state.queryRunning) return;
    const selection = state.editorSelection?.tabId === tab.id ? state.editorSelection.sql : undefined;
    const sql = selection?.trim() || tab.content.trim();
    const writePlan = (plan: QueryTab["plan"]) => set((current) => ({
      queryTabs: current.queryTabs.map((item) => item.id === tab.id && item.database === tab.database
        && item.connectionId === tab.connectionId && item.content === tab.content ? { ...item, plan } : item),
    }));
    set({ resultsVisible: true, activeResultTab: "plan" });
    if (!state.activeConnectionRequest || tab.connectionId && tab.connectionId !== state.activeConnectionRequest.profile.id || !sql) {
      writePlan({ xml: [], message: sql ? "Sekmenin bağlı olduğu bağlantıyı seçin." : "Editöre bir SQL sorgusu yazın." });
      return;
    }
    set({ queryRunning: true, statusMessage: "Tahmini plan alınıyor…" });
    writePlan({ xml: [], message: "Tahmini plan alınıyor…" });
    try {
      const xml = await connectionApi.executionPlan(state.activeConnectionRequest, tab.database ?? state.activeDatabase, sql);
      writePlan({ xml });
      set({ statusMessage: "Tahmini plan hazır" });
    } catch (error) {
      writePlan({ xml: [], message: errorMessage(error) });
      set({ statusMessage: "Yürütme planı alınamadı" });
    } finally {
      set({ queryRunning: false });
    }
  },
  runActiveQuery: async (selection) => {
    const state = get();
    if (state.queryRunning) return;
    const selected = selection ?? (state.editorSelection?.tabId === state.activeQueryTab ? state.editorSelection.sql : "");
    const tab = state.queryTabs.find((item) => item.id === state.activeQueryTab);
    const sql = selected.trim() || tab?.content.trim() || "";
    if (!state.activeConnectionRequest) {
      set({ resultsVisible: true, activeResultTab: "messages", queryResult: { ...emptyResult, message: "Önce üst soldaki bağlantı düğmesinden bir bağlantı seçin." }, statusMessage: "Bağlantı seçilmedi" });
      return;
    }
    if (tab?.connectionId && tab.connectionId !== state.activeConnectionRequest.profile.id) {
      set({ resultsVisible: true, activeResultTab: "messages", queryResult: { ...emptyResult, message: "Sekmenin bağlı olduğu bağlantıyı seçin veya veritabanı listesinden yeni bir hedef belirleyin." }, statusMessage: "Sekmenin bağlantısı etkin değil" });
      return;
    }
    if (!sql) {
      set({ resultsVisible: true, activeResultTab: "messages", queryResult: { ...emptyResult, message: "Editöre bir SQL sorgusu yazın." }, statusMessage: "Sorgu boş" });
      return;
    }
    if (tab) saveQueryVersion(tab);
    set({ queryRunning: true, statusMessage: "Sorgu çalıştırılıyor…" });
    try {
      const queryResult = await connectionApi.execute(state.activeConnectionRequest, tab?.database ?? state.activeDatabase, sql);
      set({ queryResult, resultsVisible: !queryResult.succeeded || get().resultsVisible, activeResultTab: queryResult.succeeded && queryResult.resultSets.length ? "results" : "messages", statusMessage: !queryResult.succeeded ? "Sorgu hatası · SQL Server mesajı gösteriliyor" : `${queryResult.resultSets.reduce((count, result) => count + result.rows.length, 0)} satır · ${queryResult.durationMs} ms` });
    } catch (error) {
      set({ queryResult: { ...emptyResult, message: errorMessage(error) }, resultsVisible: true, activeResultTab: "messages", statusMessage: "Sorgu hatası" });
    } finally {
      set({ queryRunning: false });
    }
  },
}));
