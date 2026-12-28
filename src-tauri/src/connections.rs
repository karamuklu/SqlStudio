use serde::{Deserialize, Serialize};
use serde_json::Value;
use futures_util::TryStreamExt;
use std::{error::Error as StdError, fs, path::PathBuf, time::Duration};
use tauri::{AppHandle, Manager};
use tiberius::{AuthMethod, Client, ColumnData, Config, EncryptionLevel, FromSql, QueryItem, SqlBrowser};
use tokio::net::{TcpStream, UdpSocket};
use tokio_util::compat::{Compat, TokioAsyncWriteCompatExt};

#[path = "sql_batches.rs"]
mod sql_batches;

const KEYRING_SERVICE: &str = "com.karamuklu.sqlstudio";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionProfile {
    pub id: String,
    pub name: String,
    pub description: String,
    pub color: String,
    pub environment: String,
    pub host: String,
    pub port: u16,
    pub instance: String,
    pub database: String,
    pub auth_type: String,
    pub username: String,
    pub save_password: String,
    pub encrypt: bool,
    pub trust_server_certificate: bool,
    pub connect_timeout_seconds: u64,
    pub query_timeout_seconds: u64,
    pub application_name: String,
    pub readonly: bool,
    pub url: String,
    pub ssh: SshConfig,
    pub schemas: Vec<String>,
    pub hide_system_databases: bool,
    pub advanced: Vec<AdvancedProperty>,
    #[serde(default)]
    pub startup_sql: String,
    #[serde(default = "default_true")]
    pub auto_commit: bool,
    #[serde(default = "default_schema")]
    pub default_schema: String,
    #[serde(default = "default_pool_size")]
    pub pool_size: u16,
    #[serde(default)]
    pub ca_certificate_path: String,
    #[serde(default)]
    pub language: String,
    #[serde(default)]
    pub date_format: String,
}

fn default_true() -> bool { true }
fn default_schema() -> String { "dbo".to_string() }
fn default_pool_size() -> u16 { 5 }

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SshConfig {
    pub enabled: bool,
    pub host: String,
    pub port: u16,
    pub username: String,
    pub auth_method: String,
    pub private_key_path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdvancedProperty {
    pub key: String,
    pub value: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionRequest {
    pub profile: ConnectionProfile,
    pub password: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionTestResult {
    pub success: bool,
    pub duration_ms: u128,
    pub server_version: String,
    pub server_name: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SqlInstanceInfo {
    pub name: String,
    pub port: u16,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseObject {
    pub schema: String,
    pub name: String,
    pub kind: String,
    pub parent_name: Option<String>,
    pub detail: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseObjectsResult {
    pub database: String,
    pub objects: Vec<DatabaseObject>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ObjectDefinitionResult {
    pub schema: String,
    pub name: String,
    pub kind: String,
    pub definition: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QueryResultSet {
    pub columns: Vec<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub column_types: Vec<&'static str>,
    pub rows: Vec<Vec<Value>>,
    pub truncated: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QueryExecutionResult {
    pub result_sets: Vec<QueryResultSet>,
    pub succeeded: bool,
    pub duration_ms: u128,
    pub message: String,
}

fn profiles_path(app: &AppHandle) -> Result<PathBuf, String> {
    let directory = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("Uygulama veri klasörü bulunamadı: {error}"))?;
    fs::create_dir_all(&directory)
        .map_err(|error| format!("Uygulama veri klasörü oluşturulamadı: {error}"))?;
    Ok(directory.join("connections.json"))
}

#[tauri::command]
pub fn load_connection_profiles(app: AppHandle) -> Result<Vec<ConnectionProfile>, String> {
    let path = profiles_path(&app)?;
    if !path.exists() {
        return Ok(Vec::new());
    }
    let content = fs::read_to_string(path)
        .map_err(|error| format!("Bağlantı tanımları okunamadı: {error}"))?;
    serde_json::from_str(&content)
        .map_err(|error| format!("Bağlantı tanımları geçersiz: {error}"))
}

#[tauri::command]
pub fn save_connection_profiles(
    app: AppHandle,
    profiles: Vec<ConnectionProfile>,
) -> Result<(), String> {
    let path = profiles_path(&app)?;
    let temporary_path = path.with_extension("json.tmp");
    let content = serde_json::to_string_pretty(&profiles)
        .map_err(|error| format!("Bağlantı tanımları hazırlanamadı: {error}"))?;
    fs::write(&temporary_path, content)
        .map_err(|error| format!("Bağlantı tanımları yazılamadı: {error}"))?;
    fs::rename(&temporary_path, &path)
        .map_err(|error| format!("Bağlantı tanımları kaydedilemedi: {error}"))
}

fn credential_entry(connection_id: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYRING_SERVICE, connection_id)
        .map_err(|error| format!("Windows Credential Manager açılamadı: {error}"))
}

#[tauri::command]
pub fn store_connection_password(connection_id: String, password: String) -> Result<(), String> {
    credential_entry(&connection_id)?
        .set_password(&password)
        .map_err(|error| format!("Parola güvenli kasaya kaydedilemedi: {error}"))
}

#[tauri::command]
pub fn delete_connection_password(connection_id: String) -> Result<(), String> {
    match credential_entry(&connection_id)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(error) => Err(format!("Kayıtlı parola silinemedi: {error}")),
    }
}

fn resolve_password(request: &ConnectionRequest) -> Result<String, String> {
    if let Some(password) = request.password.as_ref().filter(|value| !value.is_empty()) {
        return Ok(password.clone());
    }
    credential_entry(&request.profile.id)?
        .get_password()
        .map_err(|_| "Parola girilmedi veya güvenli kasada kayıtlı parola bulunamadı.".to_string())
}

fn effective_host_instance(profile: &ConnectionProfile) -> (&str, Option<&str>) {
    let raw_host = profile.host.trim();
    if !profile.instance.trim().is_empty() {
        return (raw_host.split_once('\\').map_or(raw_host, |(host, _)| host), Some(profile.instance.trim()));
    }
    raw_host
        .split_once('\\')
        .map_or((raw_host, None), |(host, instance)| (host.trim(), Some(instance.trim())))
}

fn build_config(request: &ConnectionRequest) -> Result<Config, String> {
    let profile = &request.profile;
    if profile.host.trim().is_empty() {
        return Err("Sunucu alanı boş olamaz.".to_string());
    }

    let (host, instance) = effective_host_instance(profile);
    let mut config = Config::new();
    config.host(host);
    config.port(if profile.port == 0 { 1433 } else { profile.port });
    if let Some(instance) = instance.filter(|value| !value.is_empty()) {
        config.instance_name(instance);
    }
    if !profile.database.trim().is_empty() {
        config.database(profile.database.trim());
    }
    config.application_name(if profile.application_name.trim().is_empty() {
        "SqlStudio"
    } else {
        profile.application_name.trim()
    });
    config.readonly(profile.readonly);
    if profile.encrypt {
        config.encryption(EncryptionLevel::Required);
        if profile.trust_server_certificate {
            config.trust_cert();
        }
    } else {
        // Keep the login packet protected even when full-session encryption is disabled.
        config.encryption(EncryptionLevel::Off);
    }

    match profile.auth_type.as_str() {
        #[cfg(windows)]
        "integrated" => config.authentication(AuthMethod::Integrated),
        #[cfg(not(windows))]
        "integrated" => return Err("Windows kimlik doğrulaması bu platformda desteklenmiyor. SQL Server kullanıcı adı ve parolasıyla bağlanın.".to_string()),
        "sqlServer" => {
            if profile.username.trim().is_empty() {
                return Err("SQL Server kimlik doğrulaması için kullanıcı adı zorunludur.".to_string());
            }
            config.authentication(AuthMethod::sql_server(
                profile.username.trim(),
                resolve_password(request)?,
            ));
        }
        "azureAdPassword" => {
            return Err("Azure AD kullanıcı/parola akışı erişim belirteci gerektirir; bu kimlik doğrulama türü henüz etkin değil.".to_string());
        }
        "none" => config.authentication(AuthMethod::None),
        _ => return Err("Bilinmeyen kimlik doğrulama türü.".to_string()),
    }

    Ok(config)
}

async fn open_client(
    request: &ConnectionRequest,
) -> Result<Client<Compat<TcpStream>>, String> {
    if request.profile.ssh.enabled {
        return Err("SSH tüneli yapılandırıldı ancak yerel tünel hizmeti henüz başlatılmadı.".to_string());
    }

    let has_named_instance = effective_host_instance(&request.profile).1.is_some();
    // Port 1433 is the form default, so a named instance still needs SQL Browser.
    // Once discovery supplies a non-default port, connect directly so the saved
    // profile keeps working even when SQL Browser is later unavailable.
    let use_sql_browser = has_named_instance && request.profile.port == 1433;
    let config = build_config(request)?;
    let timeout = Duration::from_secs(request.profile.connect_timeout_seconds.max(1));
    let tcp = if !use_sql_browser {
        tokio::time::timeout(timeout, TcpStream::connect(config.get_addr()))
            .await
            .map_err(|_| "Bağlantı zaman aşımına uğradı. Sunucu ve güvenlik duvarını kontrol edin.".to_string())?
            .map_err(|error| translate_connection_error(&error.to_string()))?
    } else {
        tokio::time::timeout(timeout, TcpStream::connect_named(&config))
            .await
            .map_err(|_| "SQL Browser yanıt vermedi. Instance adını veya 1434/UDP erişimini kontrol edin.".to_string())?
            .map_err(|error| translate_connection_error(&error.to_string()))?
    };
    tcp.set_nodelay(true)
        .map_err(|error| format!("TCP bağlantısı hazırlanamadı: {error}"))?;
    tokio::time::timeout(timeout, Client::connect(config, tcp.compat_write()))
        .await
        .map_err(|_| "SQL Server oturum açma işlemi zaman aşımına uğradı.".to_string())?
        .map_err(|error| translate_connection_error(&error_chain(&error)))
}

fn translate_connection_error(error: &str) -> String {
    let lower = error.to_lowercase();
    if lower.contains("login failed") {
        return format!("Kimlik doğrulama başarısız. SSMS'te 'sa' ile bağlanıyorsanız Kimlik doğrulama alanında 'Kullanıcı adı ve parola'yı seçip aynı SQL hesabını kullanın. ({error})");
    }
    if lower.contains("certificate") || lower.contains("tls") {
        return format!("TLS sertifikası doğrulanamadı. Sertifika ayarlarını kontrol edin. ({error})");
    }
    if lower.contains("refused") || lower.contains("actively refused") {
        return format!("Sunucu bağlantıyı reddetti. SQL Server TCP/IP ve port ayarlarını kontrol edin. ({error})");
    }
    if lower.contains("11001") || lower.contains("name") || lower.contains("dns") {
        return format!("Sunucu adı çözümlenemedi. SUNUCU\\INSTANCE yazdıysanız instance adının doğru olduğunu ve SQL Server Browser hizmetinin çalıştığını kontrol edin. ({error})");
    }
    format!("SQL Server bağlantısı kurulamadı: {error}")
}

fn error_chain(error: &(dyn StdError + 'static)) -> String {
    let mut messages = vec![error.to_string()];
    let mut source = error.source();
    while let Some(cause) = source {
        let message = cause.to_string();
        if !messages.contains(&message) {
            messages.push(message);
        }
        source = cause.source();
    }
    messages.join(" → ")
}

#[tauri::command]
pub async fn test_sql_connection(
    request: ConnectionRequest,
) -> Result<ConnectionTestResult, String> {
    let started = std::time::Instant::now();
    let mut client = open_client(&request).await?;
    let query_timeout = Duration::from_secs(request.profile.query_timeout_seconds.max(1));
    let row = tokio::time::timeout(query_timeout, async {
        client
            .simple_query(
                "SELECT CONVERT(nvarchar(128), SERVERPROPERTY('ProductVersion')) AS version, @@SERVERNAME AS server_name",
            )
            .await?
            .into_row()
            .await
    })
        .await
        .map_err(|_| "Bağlantı testi sorgusu zaman aşımına uğradı.".to_string())?
        .map_err(|error| translate_connection_error(&error_chain(&error)))?
        .ok_or_else(|| "Sunucu sürüm bilgisi döndürmedi.".to_string())?;
    let version = row.get::<&str, _>("version").unwrap_or("Bilinmiyor").to_string();
    let server_name = row
        .get::<&str, _>("server_name")
        .unwrap_or(request.profile.host.as_str())
        .to_string();

    Ok(ConnectionTestResult {
        success: true,
        duration_ms: started.elapsed().as_millis(),
        server_version: version,
        server_name,
        message: "Bağlantı başarılı.".to_string(),
    })
}

#[tauri::command]
pub async fn list_sql_databases(request: ConnectionRequest) -> Result<Vec<String>, String> {
    let mut client = open_client(&request).await?;
    let query_timeout = Duration::from_secs(request.profile.query_timeout_seconds.max(1));
    let rows = tokio::time::timeout(query_timeout, async {
        client
            .simple_query("SELECT name FROM sys.databases WHERE state = 0 ORDER BY name")
            .await?
            .into_first_result()
            .await
    })
        .await
        .map_err(|_| "Veritabanı listesi sorgusu zaman aşımına uğradı.".to_string())?
        .map_err(|error| translate_connection_error(&error_chain(&error)))?;
    Ok(rows
        .into_iter()
        .filter_map(|row| row.get::<&str, _>("name").map(str::to_string))
        .collect())
}

fn request_for_database(mut request: ConnectionRequest, database: &str) -> Result<ConnectionRequest, String> {
    let database = database.trim();
    if database.is_empty() {
        return Err("Veritabanı seçilmedi.".to_string());
    }
    request.profile.database = database.to_string();
    Ok(request)
}

#[tauri::command]
pub async fn load_database_objects(request: ConnectionRequest, database: String) -> Result<DatabaseObjectsResult, String> {
    let request = request_for_database(request, &database)?;
    let mut client = open_client(&request).await?;
    let query_timeout = Duration::from_secs(request.profile.query_timeout_seconds.max(1));
    let rows = tokio::time::timeout(query_timeout, async {
        client.simple_query(
            r#"SELECT
                    CONVERT(nvarchar(128), s.name) AS schema_name,
                    CONVERT(nvarchar(128), o.name) AS object_name,
                    CONVERT(nvarchar(16), CASE
                        WHEN o.type = 'U' THEN 'table'
                        WHEN o.type = 'V' THEN 'view'
                        WHEN o.type = 'P' THEN 'procedure'
                        ELSE 'function'
                    END) AS object_kind,
                    CAST(NULL AS nvarchar(128)) AS parent_name,
                    CAST(NULL AS nvarchar(256)) AS detail
               FROM sys.objects o
               INNER JOIN sys.schemas s ON s.schema_id = o.schema_id
              WHERE o.is_ms_shipped = 0
                AND o.type IN ('U','V','P','FN','IF','TF')
              ORDER BY
                    CASE o.type WHEN 'U' THEN 1 WHEN 'V' THEN 2 WHEN 'P' THEN 3 ELSE 4 END,
                    s.name,
                    o.name"#,
        ).await?.into_first_result().await
    })
        .await
        .map_err(|_| "Veritabanı nesneleri sorgusu zaman aşımına uğradı.".to_string())?
        .map_err(|error| translate_connection_error(&error_chain(&error)))?;
    let objects = rows.into_iter().filter_map(|row| {
        Some(DatabaseObject {
            schema: row.get::<&str, _>("schema_name")?.to_string(),
            name: row.get::<&str, _>("object_name")?.to_string(),
            kind: row.get::<&str, _>("object_kind")?.to_string(),
            parent_name: row.get::<&str, _>("parent_name").map(str::to_string),
            detail: row.get::<&str, _>("detail").map(str::to_string),
        })
    }).collect();
    Ok(DatabaseObjectsResult { database, objects })
}

fn sql_literal(value: &str) -> String {
    value.replace('\'', "''")
}

#[tauri::command]
pub async fn load_object_children(
    request: ConnectionRequest,
    database: String,
    schema: String,
    object_name: String,
) -> Result<DatabaseObjectsResult, String> {
    let request = request_for_database(request, &database)?;
    let mut client = open_client(&request).await?;
    let schema = sql_literal(schema.trim());
    let object_name = sql_literal(object_name.trim());
    let sql = format!(
        r#"DECLARE @object_id int =
               OBJECT_ID(N'[{}].[' + REPLACE(N'{}', ']', ']]') + N']');

           SELECT schema_name, object_name, object_kind, parent_name, detail
             FROM (
               SELECT
                      CONVERT(nvarchar(128), s.name) AS schema_name,
                      CONVERT(nvarchar(128), c.name) AS object_name,
                      CONVERT(nvarchar(16), 'column') AS object_kind,
                      CONVERT(nvarchar(128), o.name) AS parent_name,
                      CONVERT(nvarchar(256),
                          ty.name
                          + CASE
                              WHEN ty.name IN ('varchar','char','varbinary','binary')
                                  THEN '(' + CASE WHEN c.max_length = -1 THEN 'max' ELSE CONVERT(varchar(10), c.max_length) END + ')'
                              WHEN ty.name IN ('nvarchar','nchar')
                                  THEN '(' + CASE WHEN c.max_length = -1 THEN 'max' ELSE CONVERT(varchar(10), c.max_length / 2) END + ')'
                              WHEN ty.name IN ('decimal','numeric')
                                  THEN '(' + CONVERT(varchar(10), c.precision) + ',' + CONVERT(varchar(10), c.scale) + ')'
                              ELSE ''
                            END
                          + CASE WHEN c.is_nullable = 1 THEN ' NULL' ELSE ' NOT NULL' END
                      ) COLLATE DATABASE_DEFAULT AS detail,
                      c.column_id AS sort_order
                 FROM sys.columns c
                 INNER JOIN sys.objects o ON o.object_id = c.object_id
                 INNER JOIN sys.schemas s ON s.schema_id = o.schema_id
                 INNER JOIN sys.types ty ON ty.user_type_id = c.user_type_id
                WHERE c.object_id = @object_id

               UNION ALL
               SELECT CONVERT(nvarchar(128), s.name), CONVERT(nvarchar(128), kc.name), 'key',
                      CONVERT(nvarchar(128), t.name), CONVERT(nvarchar(256), kc.type_desc) COLLATE DATABASE_DEFAULT, 10000
                 FROM sys.key_constraints kc
                 INNER JOIN sys.tables t ON t.object_id = kc.parent_object_id
                 INNER JOIN sys.schemas s ON s.schema_id = t.schema_id
                WHERE kc.parent_object_id = @object_id

               UNION ALL
               SELECT CONVERT(nvarchar(128), s.name), CONVERT(nvarchar(128), fk.name), 'key',
                      CONVERT(nvarchar(128), t.name), CONVERT(nvarchar(256), 'FOREIGN KEY'), 10001
                 FROM sys.foreign_keys fk
                 INNER JOIN sys.tables t ON t.object_id = fk.parent_object_id
                 INNER JOIN sys.schemas s ON s.schema_id = t.schema_id
                WHERE fk.parent_object_id = @object_id

               UNION ALL
               SELECT CONVERT(nvarchar(128), s.name), CONVERT(nvarchar(128), cc.name), 'key',
                      CONVERT(nvarchar(128), t.name), CONVERT(nvarchar(256), 'CHECK CONSTRAINT'), 10002
                 FROM sys.check_constraints cc
                 INNER JOIN sys.tables t ON t.object_id = cc.parent_object_id
                 INNER JOIN sys.schemas s ON s.schema_id = t.schema_id
                WHERE cc.parent_object_id = @object_id

               UNION ALL
               SELECT CONVERT(nvarchar(128), s.name), CONVERT(nvarchar(128), i.name), 'index',
                      CONVERT(nvarchar(128), t.name), CONVERT(nvarchar(256), i.type_desc) COLLATE DATABASE_DEFAULT, 20000 + i.index_id
                 FROM sys.indexes i
                 INNER JOIN sys.tables t ON t.object_id = i.object_id
                 INNER JOIN sys.schemas s ON s.schema_id = t.schema_id
                WHERE i.object_id = @object_id
                  AND i.index_id > 0
                  AND i.name IS NOT NULL
                  AND i.is_hypothetical = 0

               UNION ALL
               SELECT CONVERT(nvarchar(128), s.name), CONVERT(nvarchar(128), tr.name), 'trigger',
                      CONVERT(nvarchar(128), t.name),
                      CONVERT(nvarchar(256), CASE WHEN tr.is_disabled = 1 THEN 'DISABLED' ELSE 'ENABLED' END),
                      30000
                 FROM sys.triggers tr
                 INNER JOIN sys.tables t ON t.object_id = tr.parent_id
                 INNER JOIN sys.objects trigger_object ON trigger_object.object_id = tr.object_id
                 INNER JOIN sys.schemas s ON s.schema_id = trigger_object.schema_id
                WHERE tr.parent_id = @object_id
                  AND tr.is_ms_shipped = 0
             ) children
            ORDER BY sort_order, object_name"#,
        schema, object_name
    );
    let rows = tokio::time::timeout(
        Duration::from_secs(request.profile.query_timeout_seconds.max(1)),
        async { client.simple_query(sql).await?.into_first_result().await },
    )
    .await
    .map_err(|_| "Nesne ayrıntıları sorgusu zaman aşımına uğradı.".to_string())?
    .map_err(|error| translate_connection_error(&error_chain(&error)))?;
    let objects = rows.into_iter().filter_map(|row| Some(DatabaseObject {
        schema: row.get::<&str, _>("schema_name")?.to_string(),
        name: row.get::<&str, _>("object_name")?.to_string(),
        kind: row.get::<&str, _>("object_kind")?.to_string(),
        parent_name: row.get::<&str, _>("parent_name").map(str::to_string),
        detail: row.get::<&str, _>("detail").map(str::to_string),
    })).collect();
    Ok(DatabaseObjectsResult { database, objects })
}

#[tauri::command]
pub async fn load_object_definition(
    request: ConnectionRequest,
    database: String,
    identifier: String,
) -> Result<ObjectDefinitionResult, String> {
    let request = request_for_database(request, &database)?;
    let mut client = open_client(&request).await?;
    let mut parts = identifier.trim().replace('[', "").replace(']', "").split('.').map(str::to_string).collect::<Vec<_>>();
    let name = parts.pop().unwrap_or_default();
    if name.is_empty() { return Err("Tanımı açılacak nesne bulunamadı.".to_string()); }
    let object_filter = if identifier.contains('.') || identifier.trim().starts_with('[') {
        format!("o.object_id = OBJECT_ID(N'{}')", sql_literal(identifier.trim()))
    } else {
        format!("o.name = N'{}'", sql_literal(&name))
    };
    let sql = format!(
        r#"SELECT TOP (1)
                  CONVERT(nvarchar(128), s.name) AS schema_name,
                  CONVERT(nvarchar(128), o.name) AS object_name,
                  CONVERT(nvarchar(16), CASE
                      WHEN o.type = 'P' THEN 'procedure'
                      WHEN o.type = 'V' THEN 'view'
                      WHEN o.type = 'TR' THEN 'trigger'
                      ELSE 'function'
                  END) AS object_kind,
                  CONVERT(nvarchar(max), m.definition) AS definition
             FROM sys.objects o
             INNER JOIN sys.schemas s ON s.schema_id = o.schema_id
             LEFT JOIN sys.sql_modules m ON m.object_id = o.object_id
            WHERE o.is_ms_shipped = 0
              AND o.type IN ('P','V','TR','FN','IF','TF')
              AND {}
            ORDER BY CASE WHEN s.name = 'dbo' THEN 0 ELSE 1 END, s.name"#,
        object_filter
    );
    let row = client.simple_query(sql).await
        .map_err(|error| translate_connection_error(&error_chain(&error)))?
        .into_row().await
        .map_err(|error| translate_connection_error(&error_chain(&error)))?
        .ok_or_else(|| format!("{} adlı prosedür, fonksiyon, view veya trigger bulunamadı.", identifier))?;
    let definition = row.get::<&str, _>("definition").ok_or_else(|| "Nesne tanımı şifreli veya erişime kapalı.".to_string())?.to_string();
    Ok(ObjectDefinitionResult {
        schema: row.get::<&str, _>("schema_name").unwrap_or("dbo").to_string(),
        name: row.get::<&str, _>("object_name").unwrap_or(&name).to_string(),
        kind: row.get::<&str, _>("object_kind").unwrap_or("object").to_string(),
        definition,
    })
}

fn option_value<T: ToString>(value: &Option<T>) -> Value {
    value.as_ref().map_or(Value::Null, |value| Value::String(value.to_string()))
}

fn converted_value<'a, T>(value: &'a ColumnData<'static>) -> Value
where
    T: FromSql<'a> + ToString,
{
    T::from_sql(value).ok().flatten().map_or(Value::Null, |value| Value::String(value.to_string()))
}

fn column_value(value: &ColumnData<'static>) -> Value {
    match value {
        ColumnData::U8(value) => value.map_or(Value::Null, |value| Value::from(value)),
        ColumnData::I16(value) => value.map_or(Value::Null, |value| Value::from(value)),
        ColumnData::I32(value) => value.map_or(Value::Null, |value| Value::from(value)),
        ColumnData::I64(value) => value.map_or(Value::Null, |value| Value::from(value)),
        ColumnData::F32(value) => value.and_then(|value| serde_json::Number::from_f64(value as f64)).map_or(Value::Null, Value::Number),
        ColumnData::F64(value) => value.and_then(serde_json::Number::from_f64).map_or(Value::Null, Value::Number),
        ColumnData::Bit(value) => value.map_or(Value::Null, Value::Bool),
        ColumnData::String(value) => value.as_ref().map_or(Value::Null, |value| Value::String(value.to_string())),
        ColumnData::Guid(value) => option_value(value),
        ColumnData::Binary(value) => value.as_ref().map_or(Value::Null, |bytes| Value::String(bytes.iter().map(|byte| format!("{byte:02X}")).collect())),
        ColumnData::Numeric(value) => option_value(value),
        ColumnData::Xml(value) => value.as_ref().map_or(Value::Null, |value| Value::String(value.to_string())),
        ColumnData::DateTime(_) => converted_value::<chrono::NaiveDateTime>(value),
        ColumnData::SmallDateTime(_) => converted_value::<chrono::NaiveDateTime>(value),
        ColumnData::Time(_) => converted_value::<chrono::NaiveTime>(value),
        ColumnData::Date(_) => converted_value::<chrono::NaiveDate>(value),
        ColumnData::DateTime2(_) => converted_value::<chrono::NaiveDateTime>(value),
        ColumnData::DateTimeOffset(_) => converted_value::<chrono::DateTime<chrono::FixedOffset>>(value),
    }
}

#[tauri::command]
pub async fn load_completion_columns(request: ConnectionRequest, database: String, identifier: String) -> Result<Vec<String>, String> {
    let request = request_for_database(request, &database)?;
    let mut client = open_client(&request).await?;
    let rows = tokio::time::timeout(
        Duration::from_secs(request.profile.query_timeout_seconds.max(1)),
        async {
            client.query(
                "SELECT CONVERT(nvarchar(128), c.name) FROM sys.columns c
                 WHERE c.object_id = OBJECT_ID(@P1) ORDER BY c.column_id",
                &[&identifier],
            ).await?.into_first_result().await
        },
    ).await.map_err(|_| "Sütun önerileri zaman aşımına uğradı.".to_string())?
        .map_err(|error| error_chain(&error))?;
    Ok(rows.into_iter().filter_map(|row| row.get::<&str, _>(0).map(str::to_string)).collect())
}

#[tauri::command]
pub async fn load_function_parameters(request: ConnectionRequest, database: String, identifier: String) -> Result<Vec<String>, String> {
    let request = request_for_database(request, &database)?;
    let mut client = open_client(&request).await?;
    let rows = tokio::time::timeout(
        Duration::from_secs(request.profile.query_timeout_seconds.max(1)),
        async {
            client.query(
                "SELECT CONVERT(nvarchar(128), p.name)
                 FROM sys.parameters p JOIN sys.objects o ON o.object_id = p.object_id
                 WHERE p.object_id = OBJECT_ID(@P1) AND p.parameter_id > 0
                   AND o.type IN ('FN','IF','TF','FS','FT','P','PC')
                 ORDER BY p.parameter_id",
                &[&identifier],
            ).await?.into_first_result().await
        },
    ).await.map_err(|_| "Nesne parametreleri yüklenemedi: zaman aşımı.".to_string())?
        .map_err(|error| error_chain(&error))?;
    Ok(rows.into_iter().filter_map(|row| row.get::<&str, _>(0).map(str::to_string)).collect())
}

#[tauri::command]
pub async fn estimate_sql_plan(request: ConnectionRequest, database: String, sql: String) -> Result<Vec<String>, String> {
    use sqlparser::{dialect::MsSqlDialect, tokenizer::{Token, Tokenizer}};

    if sql.trim().is_empty() {
        return Err("Planı alınacak SQL sorgusu boş.".to_string());
    }
    let tokens = Tokenizer::new(&MsSqlDialect {}, &sql)
        .tokenize().map_err(|_| "Plan alınacak SQL doğrulanamadı.".to_string())?;
    if tokens.iter().any(|token| matches!(token, Token::Word(word) if word.value.eq_ignore_ascii_case("SHOWPLAN_XML"))) {
        return Err("Tahmini plan isteği SHOWPLAN_XML ayarını değiştiremez.".to_string());
    }

    let request = request_for_database(request, &database)?;
    let mut client = open_client(&request).await?;
    let timeout = Duration::from_secs(request.profile.query_timeout_seconds.max(1));
    // This connection belongs only to the plan request and is dropped on success or failure.
    let result = tokio::time::timeout(timeout, async {
        client.simple_query("SET SHOWPLAN_XML ON").await?.into_results().await?;
        client.simple_query(&sql).await?.into_results().await
    }).await.map_err(|_| "Tahmini plan isteği zaman aşımına uğradı.".to_string())?
        .map_err(|error| format!("Tahmini plan alınamadı ({database}): {}", error_chain(&error)))?;

    let plans: Vec<_> = result.into_iter().flatten().filter_map(|row| {
        match row.cells().next()?.1 {
            ColumnData::String(Some(value)) if value.contains("<ShowPlanXML") => Some(value.to_string()),
            ColumnData::Xml(Some(value)) => Some(value.to_string()),
            _ => None,
        }
    }).collect();
    if plans.is_empty() {
        return Err("SQL Server bu sorgu için tahmini plan döndürmedi.".to_string());
    }
    Ok(plans)
}

#[derive(Deserialize)]
pub struct GridEdit {
    column: usize,
    text: String,
}

const GRID_READ_ONLY: &str = "Bu sonuç güncellenemiyor. Bir tablodan, bütün birincil anahtar sütunlarını içeren tek bir SELECT çalıştırın.";

fn grid_value_matches(server: &Value, original: &Value) -> bool {
    match (server, original) {
        (Value::Number(server), Value::Number(original)) if server.is_f64() => {
            // JSON.stringify serializes whole floating-point values as integers.
            server.as_f64() == original.as_f64()
        }
        _ => server == original,
    }
}

fn grid_identifier(name: &str) -> String {
    format!("[{}]", name.replace(']', "]]"))
}

#[tauri::command]
pub async fn update_grid_row(
    request: ConnectionRequest,
    database: String,
    sql: String,
    result_columns: Vec<String>,
    original: Vec<Value>,
    edits: Vec<GridEdit>,
) -> Result<Vec<Value>, String> {
    use sqlparser::{ast::{SetExpr, Statement, TableFactor}, dialect::MsSqlDialect, parser::Parser};
    use tiberius::Query;

    if request.profile.readonly {
        return Err("Bağlantı salt okunur.".into());
    }
    let statements = Parser::parse_sql(&MsSqlDialect {}, &sql).map_err(|_| GRID_READ_ONLY)?;
    let [Statement::Query(query)] = statements.as_slice() else { return Err(GRID_READ_ONLY.into()); };
    let SetExpr::Select(select) = query.body.as_ref() else { return Err(GRID_READ_ONLY.into()); };
    let [from] = select.from.as_slice() else { return Err(GRID_READ_ONLY.into()); };
    let TableFactor::Table { args: None, name, .. } = &from.relation else { return Err(GRID_READ_ONLY.into()); };
    if query.with.is_some() || select.into.is_some() || !from.joins.is_empty() || name.0.len() > 2 {
        return Err(GRID_READ_ONLY.into());
    }

    let request = request_for_database(request, &database)?;
    let mut client = open_client(&request).await?;
    let timeout = Duration::from_secs(request.profile.query_timeout_seconds.max(1));
    let sql_error = |error: tiberius::error::Error| error_chain(&error);

    let values = tokio::time::timeout(timeout, async {
        // Resolve base-column lineage and the complete primary key on the server.
        let metadata = client.query(r#"
            SELECT d.name, d.source_schema, d.source_table, d.source_column, c.column_id,
                   c.system_type_id, d.is_updateable, c.is_identity, c.is_computed,
                   c.generated_always_type, ic.key_ordinal,
                   (SELECT COUNT(*) FROM sys.index_columns AS k
                    WHERE k.object_id = i.object_id AND k.index_id = i.index_id AND k.key_ordinal > 0) AS key_count
            FROM sys.dm_exec_describe_first_result_set(@P1, NULL, 1) AS d
            LEFT JOIN sys.schemas AS s ON s.name = d.source_schema
            LEFT JOIN sys.tables AS t ON t.schema_id = s.schema_id AND t.name = d.source_table
                 AND d.source_server IS NULL AND d.source_database = DB_NAME()
            LEFT JOIN sys.columns AS c ON c.object_id = t.object_id AND c.name = d.source_column
            LEFT JOIN sys.indexes AS i ON i.object_id = t.object_id AND i.is_primary_key = 1
            LEFT JOIN sys.index_columns AS ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id
                 AND ic.column_id = c.column_id AND ic.key_ordinal > 0
            WHERE d.is_hidden = 0
            ORDER BY d.column_ordinal
        "#, &[&sql]).await.map_err(sql_error)?.into_first_result().await.map_err(sql_error)?;

        let Some(first) = metadata.first() else { return Err(GRID_READ_ONLY.into()); };
        let schema = first.get::<&str, _>("source_schema");
        let table = first.get::<&str, _>("source_table");
        let key_count = first.get::<i32, _>("key_count").unwrap_or(0) as usize;
        let matches_table = match name.0.as_slice() {
            [name] => table.is_some_and(|actual| actual.eq_ignore_ascii_case(&name.value)),
            [prefix, name] => schema.is_some_and(|actual| actual.eq_ignore_ascii_case(&prefix.value))
                && table.is_some_and(|actual| actual.eq_ignore_ascii_case(&name.value)),
            _ => false,
        };
        if !matches_table || key_count == 0 || metadata.len() != original.len()
            || !metadata.iter().map(|column| column.get::<&str, _>("name")).eq(result_columns.iter().map(|name| Some(name.as_str())))
            || edits.is_empty()
        {
            return Err(GRID_READ_ONLY.into());
        }
        let target = format!("{}.{}", grid_identifier(schema.ok_or(GRID_READ_ONLY)?), grid_identifier(table.ok_or(GRID_READ_ONLY)?));
        let mut columns = Vec::new();
        let mut keys = Vec::new();
        let mut ids = std::collections::HashSet::new();
        for (index, column) in metadata.iter().enumerate() {
            let id = column.get::<i32, _>("column_id").ok_or(GRID_READ_ONLY)?;
            if column.get::<&str, _>("source_schema") != schema
                || column.get::<&str, _>("source_table") != table || !ids.insert(id)
            {
                return Err(GRID_READ_ONLY.into());
            }
            columns.push(grid_identifier(column.get::<&str, _>("source_column").ok_or(GRID_READ_ONLY)?));
            if column.get::<u8, _>("key_ordinal").is_some() {
                let value = match (column.get::<u8, _>("system_type_id"), &original[index]) {
                    (Some(36 | 167 | 175 | 231 | 239), Value::String(text)) => text.clone(),
                    (Some(48 | 52 | 56 | 127), Value::Number(number)) if number.as_i64().is_some_and(|n| n.unsigned_abs() <= 9_007_199_254_740_991) => number.to_string(),
                    _ => return Err("Birincil anahtar değeri güvenle eşleştirilemedi.".into()),
                };
                keys.push((index, value));
            }
        }
        if keys.len() != key_count { return Err(GRID_READ_ONLY.into()); }
        let mut changed = std::collections::HashSet::new();
        let mut assignments = Vec::new();
        for (index, edit) in edits.iter().enumerate() {
            let column = metadata.get(edit.column).ok_or(GRID_READ_ONLY)?;
            // Only types with a supported textual input representation are writable.
            let supported = matches!(column.get::<u8, _>("system_type_id"),
                Some(36 | 40 | 41 | 42 | 43 | 48 | 52 | 56 | 58 | 59 | 60 | 61 | 62 | 104 | 106 | 108 | 122 | 127 | 167 | 175 | 231 | 239));
            if !supported || !changed.insert(edit.column)
                || column.get::<u8, _>("key_ordinal").is_some()
                || column.get::<u8, _>("generated_always_type") != Some(0)
                || column.get::<bool, _>("is_updateable") != Some(true)
                || column.get::<bool, _>("is_identity") != Some(false)
                || column.get::<bool, _>("is_computed") != Some(false)
            {
                return Err(format!("{} sütunu bu sonuçtan güncellenemiyor.", columns[edit.column]));
            }
            assignments.push(format!("{} = @P{}", columns[edit.column], keys.len() + index + 1));
        }
        let predicate = keys.iter().enumerate().map(|(i, (column, _))|
            format!("{} = @P{}", columns[*column], i + 1)).collect::<Vec<_>>().join(" AND ");
        let projection = columns.join(", ");

        client.simple_query("SET XACT_ABORT ON; SET ANSI_WARNINGS ON; BEGIN TRANSACTION;").await
            .map_err(sql_error)?.into_results().await.map_err(sql_error)?;
        let mut before = Query::new(format!("SELECT {projection} FROM {target} WITH (UPDLOCK, HOLDLOCK) WHERE {predicate}"));
        for (_, value) in &keys { before.bind(value.clone()); }
        let prior = before.query(&mut client).await.map_err(sql_error)?.into_first_result().await.map_err(sql_error)?;
        if prior.len() != 1 || !prior[0].cells().zip(&original)
            .all(|((_, value), original)| grid_value_matches(&column_value(value), original))
        {
            return Err("Satır değişmiş veya silinmiş. Sorguyu yeniden çalıştırın.".into());
        }

        let mut update = Query::new(format!(
            "DECLARE @changed TABLE (n int); UPDATE {target} SET {} OUTPUT 1 INTO @changed WHERE {predicate}; SELECT COUNT(*) AS sqlstudio_updated FROM @changed;",
            assignments.join(", ")
        ));
        for (_, value) in &keys { update.bind(value.clone()); }
        for edit in &edits { update.bind(edit.text.clone()); }
        let counts = update.query(&mut client).await.map_err(sql_error)?.into_results().await.map_err(sql_error)?;
        if counts.last().and_then(|rows| rows.first()).and_then(|row| row.try_get::<i32, _>("sqlstudio_updated").ok().flatten()) != Some(1) {
            return Err("Güncelleme tam olarak bir satırı etkilemedi.".into());
        }

        let mut after = Query::new(format!("SELECT {projection} FROM {target} WHERE {predicate}"));
        for (_, value) in &keys { after.bind(value.clone()); }
        let mut rows = after.query(&mut client).await.map_err(sql_error)?.into_first_result().await.map_err(sql_error)?;
        let row = rows.pop().filter(|_| rows.is_empty()).ok_or("Güncellenen satır doğrulanamadı.")?;
        Ok::<_, String>(row.cells().map(|(_, value)| column_value(value)).collect::<Vec<_>>())
    }).await.map_err(|_| "Satır güncelleme zaman aşımına uğradı. Sorguyu yeniden çalıştırın.".to_string())??;

    // Any early return drops the dedicated connection and SQL Server rolls back.
    let commit = tokio::time::timeout(timeout, async {
        client.simple_query("COMMIT TRANSACTION;").await?.into_results().await
    }).await;
    if !matches!(commit, Ok(Ok(_))) {
        return Err("Kaydetme sonucu doğrulanamadı. Tekrar denemeden önce sorguyu yeniden çalıştırın.".into());
    }
    Ok(values)
}


#[tauri::command]
pub async fn execute_sql_query(request: ConnectionRequest, database: String, sql: String) -> Result<QueryExecutionResult, String> {
    let batches = sql_batches::split(&sql)?;
    execute_batches(request, database, &batches, 100_000, None).await
}

fn result_column_type(column_type: tiberius::ColumnType) -> &'static str {
    use tiberius::ColumnType::*;
    match column_type {
        Null => "null",
        Bit | Bitn => "bit",
        Int1 => "tinyint",
        Int2 => "smallint",
        Int4 => "int",
        Int8 => "bigint",
        Intn => "integer",
        Datetime4 => "smalldatetime",
        Float4 => "real",
        Float8 | Floatn => "float",
        Money => "money",
        Money4 => "smallmoney",
        Datetime | Datetimen => "datetime",
        Guid => "uniqueidentifier",
        Decimaln => "decimal",
        Numericn => "numeric",
        Daten => "date",
        Timen => "time",
        Datetime2 => "datetime2",
        DatetimeOffsetn => "datetimeoffset",
        BigVarBin => "varbinary",
        BigVarChar => "varchar",
        BigBinary => "binary",
        BigChar => "char",
        NVarchar => "nvarchar",
        NChar => "nchar",
        Xml => "xml",
        Udt => "udt",
        Text => "text",
        Image => "image",
        NText => "ntext",
        SSVariant => "sql_variant",
    }
}

fn query_failure_message(database: &str, error: &tiberius::error::Error) -> String {
    if let tiberius::error::Error::Server(token) = error {
        let mut message = format!(
            "SQL Server hata {} (Seviye {}, Durum {}, Satır {})\nVeritabanı: {}\nSunucu: {}",
            token.code(), token.class(), token.state(), token.line(), database, token.server()
        );
        if !token.procedure().is_empty() {
            message.push_str(&format!("\nNesne: {}", token.procedure()));
        }
        message.push_str("\n\n");
        message.push_str(token.message());
        if token.code() == 512 {
            message.push_str("\n\nAçıklama: Tek bir değer beklenen yerde alt sorgu birden fazla kayıt döndürdü.");
        }
        return message;
    }
    format!("Sorgu çalıştırılamadı (veritabanı: {database}): {}", error_chain(error))
}

pub(crate) async fn execute_query_with_limits(
    request: ConnectionRequest, database: String, sql: String, max_rows: usize, max_bytes: Option<usize>,
) -> Result<QueryExecutionResult, String> {
    execute_batches(request, database, &[sql_batches::Batch { sql: &sql, repeat: 1 }], max_rows, max_bytes).await
}

async fn execute_batches(
    request: ConnectionRequest, database: String, batches: &[sql_batches::Batch<'_>],
    max_rows: usize, max_bytes: Option<usize>,
) -> Result<QueryExecutionResult, String> {
    if batches.is_empty() || batches.iter().all(|batch| batch.sql.trim().is_empty()) {
        return Err("Çalıştırılacak SQL sorgusu boş.".to_string());
    }
    let request = request_for_database(request, &database)?;
    let mut client = open_client(&request).await?;
    let query_timeout = Duration::from_secs(request.profile.query_timeout_seconds.max(1));
    let started = std::time::Instant::now();
    let mut output_bytes = 0;
    let mut stopped = false;
    let mut result_sets: Vec<QueryResultSet> = Vec::new();
    let mut row_count = 0;
    let outcome = tokio::time::timeout(query_timeout, async {
        'batches: for batch in batches {
            for _ in 0..batch.repeat {
                let mut stream = client.simple_query(batch.sql).await?;
                while let Some(item) = stream.try_next().await? {
                    match item {
                        QueryItem::Metadata(metadata) => {
                            result_sets.push(QueryResultSet {
                                columns: metadata.columns().iter().map(|column| column.name().to_string()).collect(),
                                column_types: metadata.columns().iter().map(|column| result_column_type(column.column_type())).collect(),
                                rows: Vec::new(),
                                truncated: false,
                            });
                        }
                        QueryItem::Row(row) => {
                            if let Some(result) = result_sets.last_mut() {
                                if row_count >= max_rows {
                                    result.truncated = true;
                                    if max_bytes.is_some() { stopped = true; break; }
                                    continue;
                                }
                                let values: Vec<_> = row.cells().map(|(_, value)| column_value(value)).collect();
                                if let Some(limit) = max_bytes {
                                    output_bytes += values.iter().map(|value| value.to_string().len() + 1).sum::<usize>();
                                    if output_bytes > limit {
                                        result.truncated = true;
                                        stopped = true;
                                        break;
                                    }
                                }
                                result.rows.push(values);
                                row_count += 1;
                            }
                        }
                    }
                }
                if stopped { break 'batches; }
            }
        }
        Ok::<_, tiberius::error::Error>(())
    }).await;
    let duration_ms = started.elapsed().as_millis();
    let succeeded = matches!(outcome, Ok(Ok(())));
    let message = match outcome {
        Err(_) => format!("Sorgu zaman aşımına uğradı (veritabanı: {database}, {} saniye).", query_timeout.as_secs()),
        Ok(Err(ref error)) => query_failure_message(&database, error),
        Ok(Ok(())) if stopped => format!("{row_count} satır döndü. MCP sonuç sınırına ulaşıldı. ({duration_ms} ms)"),
        Ok(Ok(())) if result_sets.is_empty() => format!("Sorgu başarıyla tamamlandı. ({duration_ms} ms)"),
        Ok(Ok(())) => format!("{} sonuç kümesi, {row_count} satır. ({duration_ms} ms)", result_sets.len()),
    };
    if !succeeded && result_sets.is_empty() {
        return Err(message);
    }
    Ok(QueryExecutionResult { result_sets, succeeded, duration_ms, message })
}

#[tauri::command]
pub async fn discover_sql_instances(host: String) -> Result<Vec<SqlInstanceInfo>, String> {
    let socket = UdpSocket::bind("0.0.0.0:0")
        .await
        .map_err(|error| format!("SQL Browser keşfi başlatılamadı: {error}"))?;
    socket
        .send_to(&[0x03], format!("{}:1434", host.trim()))
        .await
        .map_err(|error| format!("SQL Browser isteği gönderilemedi: {error}"))?;
    let mut buffer = vec![0u8; 8192];
    let (size, _) = tokio::time::timeout(Duration::from_secs(3), socket.recv_from(&mut buffer))
        .await
        .map_err(|_| "SQL Browser üç saniye içinde yanıt vermedi.".to_string())?
        .map_err(|error| format!("SQL Browser yanıtı alınamadı: {error}"))?;
    let response = String::from_utf8_lossy(&buffer[..size]);
    let mut instances = parse_sql_browser_response(&response);
    instances.sort_by(|left, right| left.name.cmp(&right.name));
    instances.dedup_by(|left, right| left.name.eq_ignore_ascii_case(&right.name));
    Ok(instances)
}

fn parse_sql_browser_response(response: &str) -> Vec<SqlInstanceInfo> {
    response
        .trim_matches(char::from(0))
        .split(";;")
        .filter_map(|record| {
            let values: Vec<&str> = record.split(';').collect();
            let value_for = |key: &str| {
                values
                    .chunks_exact(2)
                    .find(|pair| pair[0].eq_ignore_ascii_case(key))
                    .map(|pair| pair[1])
            };
            let name = value_for("InstanceName")?.trim();
            let port = value_for("tcp")?.trim().parse::<u16>().ok()?;
            (!name.is_empty()).then(|| SqlInstanceInfo { name: name.to_string(), port })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::parse_sql_browser_response;

    #[test]
    fn parses_named_instance_and_dynamic_port() {
        let instances = parse_sql_browser_response(
            "ServerName;MKA_WIN11;InstanceName;MSSQL;IsClustered;No;Version;17.0;tcp;64000;np;pipe\\sql\\query;;",
        );
        assert_eq!(instances.len(), 1);
        assert_eq!(instances[0].name, "MSSQL");
        assert_eq!(instances[0].port, 64000);
    }
}
