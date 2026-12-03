import { create } from "zustand";
import { connectionApi } from "../lib/connection-api";
import { asAlterDefinition } from "../lib/sql-language";
import type { ConnectionRequest, DatabaseObject, QueryExecutionResult } from "../types/connections";

type Theme = "light" | "dark";

export interface QueryTab {
  id: string;
  title: string;
  content: string;
  dirty: boolean;
}

const emptyResult: QueryExecutionResult = { resultSets: [], succeeded: false, durationMs: 0, message: "Henüz sorgu çalıştırılmadı." };

interface StudioState {
  theme: Theme;
  gridFontSize: number;
  setGridFontSize: (size: number) => void;
  explorerWidth: number;
  resultsHeight: number;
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
  closeQueryTab: (id: string) => void;
  updateQueryContent: (id: string, content: string) => void;
  setActiveResultTab: (tab: StudioState["activeResultTab"]) => void;
  showPhaseOneMessage: (feature: string) => void;
  openConnectionManager: () => void;
  closeConnectionManager: () => void;
  activateConnection: (request: ConnectionRequest, databases: string[]) => Promise<void>;
  setActiveDatabase: (database: string) => Promise<void>;
  loadDatabaseObjects: (database: string, force?: boolean) => Promise<void>;
  loadObjectChildren: (database: string, schema: string, objectName: string, force?: boolean) => Promise<DatabaseObject[]>;
  openObjectDefinition: (identifier: string, database?: string) => Promise<void>;
  refreshExplorer: () => Promise<void>;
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
  gridFontSize: clamp(Number(localStorage.getItem("sqlstudio:grid-font-size")) || 11, 9, 24),
  setGridFontSize: (size) => {
    const gridFontSize = clamp(size, 9, 24);
    localStorage.setItem("sqlstudio:grid-font-size", String(gridFontSize));
    set({ gridFontSize });
  },
  toggleTheme: () => set((state) => ({ theme: state.theme === "dark" ? "light" : "dark" })),
  setExplorerWidth: (width) => set({ explorerWidth: clamp(width, 190, 440) }),
  setResultsHeight: (height) => set({ resultsHeight: clamp(height, 190, 520) }),
  setActiveQueryTab: (activeQueryTab) => set({ activeQueryTab }),
  addQueryTab: () => set((state) => {
    const id = `query-${state.nextQueryNumber}`;
    return { queryTabs: [...state.queryTabs, { id, title: `Sorgu ${state.nextQueryNumber}.sql`, content: "", dirty: false }], activeQueryTab: id, nextQueryNumber: state.nextQueryNumber + 1 };
  }),
  closeQueryTab: (id) => set((state) => {
    const index = state.queryTabs.findIndex((tab) => tab.id === id);
    const queryTabs = state.queryTabs.filter((tab) => tab.id !== id);
    const activeQueryTab = state.activeQueryTab === id ? (queryTabs[Math.min(index, queryTabs.length - 1)]?.id ?? "") : state.activeQueryTab;
    return { queryTabs, activeQueryTab };
  }),
  updateQueryContent: (id, content) => set((state) => ({ queryTabs: state.queryTabs.map((tab) => tab.id === id ? { ...tab, content, dirty: content.length > 0 } : tab) })),
  setActiveResultTab: (activeResultTab) => set({ activeResultTab }),
  showPhaseOneMessage: (feature) => set({ statusMessage: `${feature} henüz etkin değil` }),
  openConnectionManager: () => set({ connectionManagerOpen: true }),
  closeConnectionManager: () => set({ connectionManagerOpen: false }),
  activateConnection: async (request, databases) => {
    const visibleDatabaseSelection = readDatabaseSelection(request.profile.id);
    const database = request.profile.database || databases[0] || "master";
    set({ activeConnectionName: request.profile.name, activeConnectionEnvironment: request.profile.environment, activeConnectionRequest: request, activeDatabase: database, availableDatabases: databases.length ? databases : [database], databaseObjects: {}, objectChildren: {}, explorerErrors: {}, explorerLoadingDatabases: [], explorerLoadingObjects: [], statusMessage: `${request.profile.name} bağlantısı seçildi` });
    set({ visibleDatabaseSelection });
    await get().loadDatabaseObjects(database);
  },
  setActiveDatabase: async (activeDatabase) => {
    set({ activeDatabase, statusMessage: `${activeDatabase} aktif veritabanı olarak seçildi` });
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
        queryTabs: [...current.queryTabs, { id, title, content: asAlterDefinition(object.definition), dirty: false }],
        activeQueryTab: id,
        statusMessage: `${object.kind}: ${object.schema}.${object.name}`,
      }));
    } catch (error) {
      set({ statusMessage: errorMessage(error), activeResultTab: "messages", queryResult: { ...emptyResult, message: errorMessage(error) } });
    }
  },
  refreshExplorer: async () => {
    const { activeConnectionRequest, activeDatabase, databaseObjects } = get();
    if (!activeConnectionRequest) return;
    const loadedDatabases = Object.keys(databaseObjects);
    await Promise.all((loadedDatabases.length ? loadedDatabases : [activeDatabase]).map((database) => get().loadDatabaseObjects(database, true)));
  },
  runActiveQuery: async (selection) => {
    const state = get();
    if (state.queryRunning) return;
    const selected = selection ?? (state.editorSelection?.tabId === state.activeQueryTab ? state.editorSelection.sql : "");
    const sql = selected.trim() || (state.queryTabs.find((tab) => tab.id === state.activeQueryTab)?.content.trim() ?? "");
    if (!state.activeConnectionRequest) {
      set({ activeResultTab: "messages", queryResult: { ...emptyResult, message: "Önce üst soldaki bağlantı düğmesinden bir bağlantı seçin." }, statusMessage: "Bağlantı seçilmedi" });
      return;
    }
    if (!sql) {
      set({ activeResultTab: "messages", queryResult: { ...emptyResult, message: "Editöre bir SQL sorgusu yazın." }, statusMessage: "Sorgu boş" });
      return;
    }
    set({ queryRunning: true, statusMessage: "Sorgu çalıştırılıyor…" });
    try {
      const queryResult = await connectionApi.execute(state.activeConnectionRequest, state.activeDatabase, sql);
      set({ queryResult, activeResultTab: queryResult.resultSets.length ? "results" : "messages", statusMessage: !queryResult.succeeded ? "Sorgu hatası · Mesajlar sekmesine bakın" : `${queryResult.resultSets.reduce((count, result) => count + result.rows.length, 0)} satır · ${queryResult.durationMs} ms` });
    } catch (error) {
      set({ queryResult: { ...emptyResult, message: errorMessage(error) }, activeResultTab: "messages", statusMessage: "Sorgu hatası" });
    } finally {
      set({ queryRunning: false });
    }
  },
}));
