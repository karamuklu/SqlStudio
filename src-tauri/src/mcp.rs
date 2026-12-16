use crate::connections::{execute_query_with_limits, ConnectionRequest};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlparser::{ast::{Query, SetExpr, Statement}, dialect::MsSqlDialect, parser::Parser, tokenizer::{Token, Tokenizer}};
use std::{fs, io::Read, path::{Path, PathBuf}, time::{Duration, SystemTime, UNIX_EPOCH}};
use tauri::{AppHandle, Manager};

const APPROVAL_WINDOW_MS: u64 = 75_000;
const MAX_REQUEST_BYTES: usize = 48_000;
const MAX_RESULT_BYTES: usize = 64_000;

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Approval {
    id: String,
    connection: String,
    database: String,
    reason: String,
    sql: String,
    created_at: u64,
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as u64
}

fn valid_id(id: &str) -> bool {
    id.len() == 32 && id.bytes().all(|b| b.is_ascii_hexdigit())
}

fn directory(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_data_dir().map(|path| path.join("mcp"))
        .map_err(|error| format!("MCP klasörü bulunamadı: {error}"))
}

fn read_request(path: &Path, id: &str) -> Result<Approval, String> {
    let metadata = fs::symlink_metadata(path).map_err(|_| "MCP isteği artık beklemiyor.".to_string())?;
    if !metadata.is_file() || metadata.len() > MAX_REQUEST_BYTES as u64 {
        return Err("MCP isteği geçersiz veya çok büyük.".to_string());
    }
    let mut bytes = Vec::new();
    fs::File::open(path).and_then(|file| file.take(MAX_REQUEST_BYTES as u64 + 1).read_to_end(&mut bytes))
        .map_err(|error| format!("MCP isteği okunamadı: {error}"))?;
    let request: Approval = serde_json::from_slice(&bytes).map_err(|_| "MCP isteği okunamadı.".to_string())?;
    let now = now_ms();
    if request.id != id || request.created_at > now || now - request.created_at >= APPROVAL_WINDOW_MS {
        return Err("MCP isteğinin onay süresi doldu.".to_string());
    }
    Ok(request)
}

fn reply(directory: &Path, id: &str, payload: Value) -> Result<(), String> {
    let tmp = directory.join(format!("{id}.reply-tmp"));
    let path = directory.join(format!("{id}.response"));
    let result = fs::write(&tmp, payload.to_string()).and_then(|_| fs::rename(&tmp, path));
    if result.is_err() {
        let _ = fs::remove_file(tmp);
    }
    result.map_err(|error| format!("MCP yanıtı yazılamadı: {error}"))
}

fn is_select_query(query: &Query) -> bool {
    fn is_select_body(body: &SetExpr) -> bool {
        match body {
            SetExpr::Select(select) => select.into.is_none(),
            SetExpr::Query(query) => is_select_query(query),
            SetExpr::SetOperation { left, right, .. } => is_select_body(left) && is_select_body(right),
            _ => false,
        }
    }

    query.with.as_ref().map_or(true, |with| {
        with.cte_tables.iter().all(|cte| is_select_query(&cte.query))
    }) && is_select_body(&query.body)
}

fn validate_select(sql: &str) -> Result<(), String> {
    if sql.chars().any(|ch| (ch.is_control() && !matches!(ch, '\n' | '\r' | '\t'))
        || matches!(ch, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')) {
        return Err("Sorgu görünmeyen kontrol karakterleri içeriyor.".to_string());
    }
    let dialect = MsSqlDialect {};
    let statements = Parser::parse_sql(&dialect, sql)
        .map_err(|_| "MCP yalnızca tek bir geçerli SELECT sorgusunu kabul eder.".to_string())?;
    if !matches!(statements.as_slice(), [Statement::Query(query)] if is_select_query(query)) {
        return Err("MCP yalnızca tek bir SELECT sorgusunu kabul eder.".to_string());
    }
    let tokens = Tokenizer::new(&dialect, sql).tokenize()
        .map_err(|_| "Sorgu doğrulanamadı.".to_string())?;
    let mut dots = 0;
    let mut previous_dot = false;
    for token in &tokens {
        match token {
            Token::Period => {
                dots += 1;
                if dots > 1 {
                    return Err("MCP sorgusunda üç veya dört parçalı nesne adları kullanılamaz.".to_string());
                }
                previous_dot = true;
            }
            Token::Whitespace(_) => {}
            Token::Word(_) if previous_dot => previous_dot = false,
            _ => { dots = 0; previous_dot = false; }
        }
    }
    let mut words = tokens.iter().filter_map(|token| match token {
        Token::Word(word) => Some((word.value.to_ascii_uppercase(), word.quote_style.is_none())),
        _ => None,
    });
    if !matches!(words.next().as_ref(), Some((word, true)) if word == "SELECT" || word == "WITH") {
        return Err("Sorgu SELECT veya WITH ile başlamalıdır.".to_string());
    }
    let forbidden = words.any(|(word, unquoted)| {
        // External rowsets and sequence advancement can have effects inside SELECT.
        matches!(word.as_str(), "OPENROWSET" | "OPENQUERY" | "OPENDATASOURCE" | "OPENXML")
            || unquoted && matches!(word.as_str(), "INTO" | "NEXT" | "EXEC" | "EXECUTE" | "INSERT"
                | "UPDATE" | "DELETE" | "MERGE" | "CREATE" | "ALTER" | "DROP" | "TRUNCATE"
                | "GRANT" | "REVOKE" | "DENY" | "BACKUP" | "RESTORE" | "USE" | "DBCC"
                | "UPDLOCK" | "XLOCK" | "TABLOCKX")
    });
    if forbidden {
        return Err("MCP sorgusunda yazma, sıra ilerletme veya harici bağlantı ifadeleri kullanılamaz.".to_string());
    }
    Ok(())
}

#[tauri::command]
pub fn mcp_pending(app: AppHandle) -> Result<Option<Approval>, String> {
    let directory = directory(&app)?;
    let entries = match fs::read_dir(&directory) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(format!("MCP klasörü okunamadı: {error}")),
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let Some(id) = path.file_stem().and_then(|name| name.to_str()) else { continue };
        if path.extension().and_then(|part| part.to_str()) != Some("request") || !valid_id(id) {
            continue;
        }
        if let Ok(request) = read_request(&path, id) {
            if let Err(error) = validate_select(&request.sql) {
                if fs::remove_file(&path).is_ok() {
                    reply(&directory, id, json!({ "error": error }))?;
                }
                continue;
            }
            return Ok(Some(request));
        }
    }
    Ok(None)
}

#[tauri::command]
pub async fn mcp_decide(
    app: AppHandle,
    approval: Approval,
    connection: Option<ConnectionRequest>,
    database: String,
    allow: bool,
) -> Result<(), String> {
    if !valid_id(&approval.id) {
        return Err("Geçersiz MCP isteği.".to_string());
    }
    let directory = directory(&app)?;
    let path = directory.join(format!("{}.request", approval.id));
    let queued = read_request(&path, &approval.id)?;
    if queued != approval {
        return Err("MCP isteği okunduktan sonra değişti.".to_string());
    }
    let approved_connection = if allow {
        let connection = connection.filter(|connection| connection.profile.name == queued.connection && database == queued.database)
            .ok_or_else(|| "SqlStudio’da etkin bağlantı ve veritabanı istekle eşleşmeli.".to_string())?;
        validate_select(&queued.sql)?;
        Some(connection)
    } else {
        None
    };
    // Only one worker may remove the original file. Execute the exact validated text.
    fs::remove_file(path).map_err(|_| "MCP isteği artık beklemiyor.".to_string())?;
    let payload = match approved_connection {
        None => json!({ "error": "SqlStudio’da etkin bağlantı veya veritabanı istekle eşleşmiyor." }),
        Some(connection) => match tokio::time::timeout(Duration::from_secs(20), execute_query_with_limits(
            connection, database, queued.sql.clone(), 200, Some(MAX_RESULT_BYTES),
        )).await {
            Ok(Ok(result)) => json!({ "result": result }),
            Ok(Err(error)) => json!({ "error": error }),
            Err(_) => json!({ "error": "MCP sorgusunun 20 saniyelik süresi doldu." }),
        },
    };
    reply(&directory, &queued.id, payload)
}

#[cfg(test)]
mod tests {
    use super::validate_select;

    #[test]
    fn allows_diagnostic_selects_and_ctes() {
        for query in [
            "SELECT TOP (20) [UPDATE], 'DELETE INTO' FROM dbo.Orders;",
            "WITH Stock AS (SELECT ItemId FROM dbo.Stock) SELECT ItemId FROM Stock;",
            "SELECT 1 UNION ALL SELECT 2",
            "SELECT * FROM dbo.Stock WITH (NOLOCK)",
        ] {
            assert!(validate_select(query).is_ok(), "{query}");
        }
    }

    #[test]
    fn refuses_writes_multiple_statements_and_external_rowsets() {
        for query in [
            "UPDATE dbo.Stock SET Balance = 0",
            "SELECT 1; SELECT 2;",
            "EXEC dbo.SendMail",
            "SET NOCOUNT ON",
            "VALUES (1)",
            "WITH c AS (SELECT 1 AS id) VALUES (1)",
            "SELECT * FROM dbo.Stock WITH (XLOCK)",
            "SELECT 1 SELECT 2",
            "SELECT * INTO dbo.Copy FROM dbo.Stock",
            "WITH c AS (SELECT Id FROM dbo.Stock) DELETE FROM c",
            "SELECT NEXT VALUE FOR dbo.Sequence",
            "SELECT * FROM OPENQUERY(Remote, 'SELECT 1')",
            "SELECT * FROM OtherDatabase.dbo.Stock",
            "SELECT * FROM OtherDatabase..Stock",
        ] {
            assert!(validate_select(query).is_err(), "{query}");
        }
    }
}
