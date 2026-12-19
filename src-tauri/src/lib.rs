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

fn safe_dump_segment(value: &str) -> bool {
    if value.is_empty() || value.len() > 200 || value.starts_with('.') || value.ends_with('.')
        || !value.chars().all(|ch| ch.is_alphanumeric() || matches!(ch, '_' | '-' | '.')) {
        return false;
    }
    let stem = value.split('.').next().unwrap_or("").to_ascii_uppercase();
    !matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL"
        | "COM1" | "COM2" | "COM3" | "COM4" | "COM5" | "COM6" | "COM7" | "COM8" | "COM9"
        | "LPT1" | "LPT2" | "LPT3" | "LPT4" | "LPT5" | "LPT6" | "LPT7" | "LPT8" | "LPT9")
}

#[tauri::command]
async fn save_schema_directory(
    app: tauri::AppHandle,
    files: Vec<SchemaDumpFile>,
    connection: String,
    database: String,
    manifest: String,
    root: Option<String>,
) -> Result<String, String> {
    const FOLDERS: &[&str] = &["DataTypes", "Indexes", "Procedures", "ScalarFunctions", "Synonyms",
        "TableFunctions", "Tables", "Triggers", "Views", "Schemas", "Constraints"];
    if !safe_dump_segment(&connection) || !safe_dump_segment(&database) {
        return Err("Geçersiz bağlantı veya veritabanı klasörü.".into());
    }
    for file in &files {
        let valid_name = file.name.strip_suffix(".sql").is_some_and(safe_dump_segment);
        if !valid_name || !FOLDERS.contains(&file.folder.as_str()) {
            return Err("Geçersiz şema dosyası yolu.".into());
        }
    }
    let root = match root.filter(|path| !path.trim().is_empty()) {
        Some(path) => std::path::PathBuf::from(path),
        None => app.path().document_dir()
            .map_err(|error| format!("Belgeler klasörü bulunamadı: {error}"))?.join("SqlStudio").join("Dump"),
    };
    if !root.is_absolute() {
        return Err("Dump için tam bir klasör yolu girin.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let parent = root.join(connection).join(format!("{database}_ddl"));
        std::fs::create_dir_all(&parent).map_err(|error| format!("Dump klasörü hazırlanamadı: {error}"))?;
        let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
            .map_err(|error| error.to_string())?.as_millis();
        // Each snapshot has an exclusive fresh directory. Never overwrite an older dump.
        let mut directory = None;
        for suffix in 0..1000 {
            let candidate = parent.join(format!("snapshot-{stamp}-{suffix}"));
            match std::fs::create_dir(&candidate) {
                Ok(()) => { directory = Some(candidate); break; }
                Err(error) if error.kind() == ErrorKind::AlreadyExists => continue,
                Err(error) => return Err(format!("Şema klasörü oluşturulamadı: {error}")),
            }
        }
        let directory = directory.ok_or("Şema klasörü için benzersiz ad oluşturulamadı.")?;
        let write_files = || -> std::io::Result<()> {
            for folder in FOLDERS {
                std::fs::create_dir(directory.join(folder))?;
            }
            for file in files {
                let path = directory.join(file.folder).join(file.name);
                std::fs::OpenOptions::new().write(true).create_new(true).open(path)?
                    .write_all(file.sql.as_bytes())?;
            }
            std::fs::OpenOptions::new().write(true).create_new(true).open(directory.join("manifest.json"))?
                .write_all(manifest.as_bytes())?;
            Ok(())
        };
        if let Err(error) = write_files() {
            // This directory was created exclusively for this operation.
            let _ = std::fs::remove_dir_all(&directory);
            return Err(format!("Şema klasörü kaydedilemedi: {error}"));
        }
        Ok(directory.to_string_lossy().into_owned())
    }).await.map_err(|error| format!("Şema klasörü kaydedilemedi: {error}"))?
}

#[tauri::command]
fn open_schema_directory(path: String) -> Result<(), String> {
    let path = std::path::PathBuf::from(path);
    if !path.is_absolute() || !path.is_dir() {
        return Err("Dump klasörü bulunamadı.".into());
    }
    #[cfg(target_os = "windows")]
    let program = "explorer.exe";
    #[cfg(target_os = "macos")]
    let program = "open";
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    let program = "xdg-open";
    std::process::Command::new(program).arg(path).spawn()
        .map(|_| ()).map_err(|error| format!("Klasör açılamadı: {error}"))
}

#[cfg(test)]
mod dump_tests {
    use super::safe_dump_segment;

    #[test]
    fn rejects_traversal_and_windows_device_names() {
        for invalid in ["..", "../abc", "dbo/Users", "CON", "NUL.test", "C:temp", "name."] {
            assert!(!safe_dump_segment(invalid));
        }
        assert!(safe_dump_segment("dbo.Çalışanlar"));
        assert!(safe_dump_segment("_CON"));
    }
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
            open_schema_directory,
            mcp::mcp_pending,
            mcp::mcp_decide,
        ])
        .run(tauri::generate_context!())
        .expect("error while running SqlStudio");
}
