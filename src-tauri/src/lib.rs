mod connections;
mod mcp;

use std::io::{ErrorKind, Write};
use tauri::Manager;

#[tauri::command]
async fn save_schema_dump(app: tauri::AppHandle, filename: String, sql: String) -> Result<String, String> {
    let Some(stem) = filename.strip_suffix(".sql") else {
        return Err("Geçersiz SQL dosya adı.".to_string());
    };
    if stem.is_empty() || stem.len() > 400 || !stem.chars().all(|ch| ch.is_alphanumeric() || matches!(ch, '_' | '-' | '.')) {
        return Err("Geçersiz SQL dosya adı.".to_string());
    }
    let directory = app.path().download_dir()
        .map_err(|error| format!("İndirilenler klasörü bulunamadı: {error}"))?;
    tauri::async_runtime::spawn_blocking(move || {
        let stem = filename.trim_end_matches(".sql");
        for index in 0..1000 {
            let name = if index == 0 { filename.clone() } else { format!("{stem} ({index}).sql") };
            let path = directory.join(name);
            let mut file = match std::fs::OpenOptions::new().write(true).create_new(true).open(&path) {
                Ok(file) => file,
                Err(error) if error.kind() == ErrorKind::AlreadyExists => continue,
                Err(error) => return Err(format!("SQL dosyası oluşturulamadı: {error}")),
            };
            if let Err(error) = file.write_all(sql.as_bytes()).and_then(|_| file.flush()) {
                drop(file);
                let _ = std::fs::remove_file(&path);
                return Err(format!("SQL dosyası kaydedilemedi: {error}"));
            }
            return Ok(path.to_string_lossy().into_owned());
        }
        Err("Bu adla çok fazla SQL dosyası var.".to_string())
    }).await.map_err(|error| format!("SQL dosyası kaydedilemedi: {error}"))?
}

#[derive(serde::Deserialize)]
struct SchemaDumpFile {
    folder: String,
    name: String,
    sql: String,
}

#[tauri::command]
async fn save_schema_directory(app: tauri::AppHandle, files: Vec<SchemaDumpFile>) -> Result<String, String> {
    const FOLDERS: &[&str] = &["DataTypes", "Indexes", "Procedures", "ScalarFunctions", "Synonyms",
        "TableFunctions", "Tables", "Triggers", "Views", "Schemas", "Constraints"];
    for file in &files {
        let valid_name = file.name.starts_with("obj-") && file.name.ends_with(".sql")
            && file.name.len() <= 400
            && file.name.chars().all(|ch| ch.is_alphanumeric() || matches!(ch, '_' | '-' | '.'));
        if !valid_name || !FOLDERS.contains(&file.folder.as_str()) {
            return Err("Geçersiz şema dosyası yolu.".into());
        }
    }
    let downloads = app.path().download_dir()
        .map_err(|error| format!("İndirilenler klasörü bulunamadı: {error}"))?;
    tauri::async_runtime::spawn_blocking(move || {
        let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
            .map_err(|error| error.to_string())?.as_millis();
        let directory = downloads.join(format!("SqlStudio-schema-{stamp}"));
        std::fs::create_dir(&directory).map_err(|error| format!("Şema klasörü oluşturulamadı: {error}"))?;
        let write_files = || -> std::io::Result<()> {
            for folder in FOLDERS {
                std::fs::create_dir(directory.join(folder))?;
            }
            for file in files {
                let path = directory.join(file.folder).join(file.name);
                std::fs::OpenOptions::new().write(true).create_new(true).open(path)?
                    .write_all(file.sql.as_bytes())?;
            }
            Ok(())
        };
        if let Err(error) = write_files() {
            let _ = std::fs::remove_dir_all(&directory);
            return Err(format!("Şema klasörü kaydedilemedi: {error}"));
        }
        Ok(directory.to_string_lossy().into_owned())
    }).await.map_err(|error| format!("Şema klasörü kaydedilemedi: {error}"))?
}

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
            connections::update_grid_row,
            connections::estimate_sql_plan,
            connections::discover_sql_instances,
            save_schema_dump,
            save_schema_directory,
            mcp::mcp_pending,
            mcp::mcp_decide,
        ])
        .run(tauri::generate_context!())
        .expect("error while running SqlStudio");
}
