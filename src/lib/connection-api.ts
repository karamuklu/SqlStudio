import { invoke } from "@tauri-apps/api/core";
import type { ConnectionProfile, ConnectionRequest, ConnectionTestResult, DatabaseObjectsResult, ObjectDefinitionResult, QueryExecutionResult, SqlInstanceInfo, SqlValue } from "../types/connections";

const gridSources = new WeakMap<QueryExecutionResult, { request: ConnectionRequest; database: string; sql: string }>();

export function getGridSource(result: QueryExecutionResult) {
  return gridSources.get(result);
}

export const connectionApi = {
  completionColumns: (request: ConnectionRequest, database: string, identifier: string) => invoke<string[]>("load_completion_columns", { request, database, identifier }),
  functionParameters: (request: ConnectionRequest, database: string, identifier: string) => invoke<string[]>("load_function_parameters", { request, database, identifier }),
  load: () => invoke<ConnectionProfile[]>("load_connection_profiles"),
  save: (profiles: ConnectionProfile[]) => invoke<void>("save_connection_profiles", { profiles }),
  storePassword: (connectionId: string, password: string) => invoke<void>("store_connection_password", { connectionId, password }),
  deletePassword: (connectionId: string) => invoke<void>("delete_connection_password", { connectionId }),
  test: (request: ConnectionRequest) => invoke<ConnectionTestResult>("test_sql_connection", { request }),
  databases: (request: ConnectionRequest) => invoke<string[]>("list_sql_databases", { request }),
  objects: (request: ConnectionRequest, database: string) => invoke<DatabaseObjectsResult>("load_database_objects", { request, database }),
  objectChildren: (request: ConnectionRequest, database: string, schema: string, objectName: string) => invoke<DatabaseObjectsResult>("load_object_children", { request, database, schema, objectName }),
  objectDefinition: (request: ConnectionRequest, database: string, identifier: string) => invoke<ObjectDefinitionResult>("load_object_definition", { request, database, identifier }),
  executionPlan: (request: ConnectionRequest, database: string, sql: string) => invoke<string[]>("estimate_sql_plan", { request, database, sql }),
  execute: async (request: ConnectionRequest, database: string, sql: string) => {
    const result = await invoke<QueryExecutionResult>("execute_sql_query", { request, database, sql });
    if (result.succeeded && result.resultSets.length === 1) {
      gridSources.set(result, { request, database, sql });
    }
    return result;
  },
  updateGridRow: (source: NonNullable<ReturnType<typeof getGridSource>>, resultColumns: string[], original: SqlValue[], edits: { column: number; text: string }[]) =>
    invoke<SqlValue[]>("update_grid_row", { ...source, resultColumns, original, edits }),
  instances: (host: string) => invoke<SqlInstanceInfo[]>("discover_sql_instances", { host }),
};
