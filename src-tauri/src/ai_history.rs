use crate::credentials::redact_secrets;
use crate::logger::DiagnosticLogger;
use serde_json::{Map, Value};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager, State};

pub const AI_TASK_HISTORY_MAX_BYTES: u64 = 2 * 1024 * 1024;

fn is_forbidden_secret_key(key: &str) -> bool {
    let lower = key.trim().to_ascii_lowercase();
    matches!(
        lower.as_str(),
        "apikey"
            | "api_key"
            | "api-key"
            | "secret"
            | "secrets"
            | "token"
            | "access_token"
            | "access-token"
            | "accesstoken"
            | "password"
            | "passwd"
            | "auth"
            | "authorization"
            | "credential"
            | "credentials"
            | "privatekey"
            | "private_key"
            | "private-key"
    )
}

fn is_prototype_pollution_key(key: &str) -> bool {
    matches!(key, "__proto__" | "constructor" | "prototype")
}

fn sanitize_history_value(value: Value, path: &str) -> Result<Value, String> {
    match value {
        Value::Object(map) => {
            let mut clean = Map::with_capacity(map.len());
            for (k, v) in map {
                if is_prototype_pollution_key(&k) {
                    return Err(format!(
                        "AI task history rejected disallowed key '{k}' at '{path}'."
                    ));
                }
                if is_forbidden_secret_key(&k) {
                    return Err(format!(
                        "AI task history rejected secret/credential key '{k}'."
                    ));
                }
                let next_path = if path.is_empty() {
                    k.clone()
                } else {
                    format!("{path}.{k}")
                };
                if k == "beforeContent" {
                    if let Value::String(ref raw_content) = v {
                        // Never persist source snapshots containing secret-like strings on disk,
                        // and never replace file contents with "[REDACTED]" (which would corrupt undo).
                        if redact_secrets(raw_content, None) != *raw_content {
                            clean.insert(k, Value::Null);
                            continue;
                        }
                    }
                    clean.insert(k, v);
                    continue;
                }
                clean.insert(k, sanitize_history_value(v, &next_path)?);
            }
            Ok(Value::Object(clean))
        }
        Value::Array(items) => {
            let mut clean = Vec::with_capacity(items.len());
            for (idx, item) in items.into_iter().enumerate() {
                clean.push(sanitize_history_value(item, &format!("{path}[{idx}]"))?);
            }
            Ok(Value::Array(clean))
        }
        Value::String(s) => Ok(Value::String(redact_secrets(&s, None))),
        other => Ok(other),
    }
}

pub fn sanitize_history_json(raw_json: &str) -> Result<String, String> {
    if raw_json.len() as u64 > AI_TASK_HISTORY_MAX_BYTES {
        return Err("AI task history exceeds maximum 2 MB storage limit.".to_string());
    }
    let parsed: Value =
        serde_json::from_str(raw_json).map_err(|e| format!("Invalid AI history JSON: {e}"))?;
    let cleaned = sanitize_history_value(parsed, "")?;
    serde_json::to_string_pretty(&cleaned)
        .map_err(|e| format!("Failed serializing sanitized AI task history: {e}"))
}

fn history_file_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Could not resolve app data directory: {e}"))?;
    Ok(dir.join("ai-task-history.json"))
}

pub fn load_history_from_path(path: &Path) -> Result<Option<String>, String> {
    if !path.exists() {
        return Ok(None);
    }
    let meta = fs::metadata(path).map_err(|e| format!("Failed inspecting AI history file: {e}"))?;
    if meta.len() > AI_TASK_HISTORY_MAX_BYTES {
        return Err("AI task history file exceeds 2 MB storage limit.".to_string());
    }
    let raw = fs::read_to_string(path).map_err(|e| format!("Failed reading AI history file: {e}"))?;
    let cleaned = sanitize_history_json(&raw)?;
    Ok(Some(cleaned))
}

pub fn save_history_to_path(path: &Path, raw_json: &str) -> Result<(), String> {
    let cleaned = sanitize_history_json(raw_json)?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed preparing AI history storage directory: {e}"))?;
    }
    fs::write(path, cleaned.as_bytes())
        .map_err(|e| format!("Failed saving AI task history file: {e}"))
}

#[tauri::command]
pub fn load_ai_task_history(
    app: AppHandle,
    logger: State<'_, DiagnosticLogger>,
) -> Result<Option<String>, String> {
    let path = history_file_path(&app)?;
    match load_history_from_path(&path) {
        Ok(val) => Ok(val),
        Err(err) => {
            logger.log("WARN", &format!("AI task history load skipped: {err}"));
            Ok(None)
        }
    }
}

#[tauri::command]
pub fn save_ai_task_history(
    app: AppHandle,
    history_json: String,
    logger: State<'_, DiagnosticLogger>,
) -> Result<(), String> {
    let path = history_file_path(&app)?;
    save_history_to_path(&path, &history_json).map_err(|err| {
        logger.log("WARN", &format!("AI task history save rejected: {err}"));
        err
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_temp_dir(name: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("torqcode_ai_history_test_{name}_{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn persists_task_history_and_scrubs_accidental_secret_tokens() {
        let dir = make_temp_dir("scrub");
        let file_path = dir.join("ai-task-history.json");

        let payload = serde_json::json!({
            "schemaVersion": 1,
            "tasks": [{
                "id": "task-1",
                "promptPreview": "Check Bearer super-secret-token-value-9999 and sk-abcdef1234567890",
                "outcome": "succeeded",
                "appliedChanges": []
            }]
        });

        save_history_to_path(&file_path, &payload.to_string()).unwrap();
        let loaded = load_history_from_path(&file_path).unwrap().unwrap();
        assert!(!loaded.contains("super-secret-token-value-9999"));
        assert!(!loaded.contains("sk-abcdef1234567890"));
        assert!(loaded.contains("[REDACTED]"));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn rejects_forbidden_secret_keys_and_prototype_pollution() {
        let dir = make_temp_dir("reject");
        let file_path = dir.join("ai-task-history.json");

        let with_secret_key = r#"{"schemaVersion":1,"apiKey":"secret","tasks":[]}"#;
        assert!(save_history_to_path(&file_path, with_secret_key)
            .unwrap_err()
            .contains("secret/credential key"));

        let with_proto = r#"{"schemaVersion":1,"__proto__":{"bad":true},"tasks":[]}"#;
        assert!(save_history_to_path(&file_path, with_proto)
            .unwrap_err()
            .contains("disallowed key"));

        let _ = fs::remove_dir_all(&dir);
    }
}
