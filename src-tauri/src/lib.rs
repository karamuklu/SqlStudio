mod connections;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            connections::load_connection_profiles,
            connections::save_connection_profiles,
            connections::store_connection_password,
            connections::delete_connection_password,
            connections::test_sql_connection,
            connections::list_sql_databases,
            connections::load_database_objects,
            connections::load_object_children,
            connections::load_object_definition,
            connections::load_function_parameters,
            connections::load_completion_columns,
            connections::execute_sql_query,
            connections::discover_sql_instances,
        ])
        .run(tauri::generate_context!())
        .expect("error while running SqlStudio");
}
