use crate::credentials::redact_secrets;
use crate::logger::DiagnosticLogger;
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager, State};

pub const MAX_PRESET_FILE_BYTES: u64 = 256 * 1024;
pub const PRESET_STORE_MAX_BYTES: u64 = 1024 * 1024;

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

fn contains_secret_like_string(raw: &str) -> bool {
    let redacted = redact_secrets(raw, None);
    redacted != raw
}

fn scan_untrusted_json_value(value: &Value, path: &str) -> Result<(), String> {
    match value {
        Value::Object(map) => {
            for (k, v) in map {
                if is_prototype_pollution_key(k) {
                    return Err(format!(
                        "Preset contains disallowed property key '{k}' at '{path}'."
                    ));
                }
                if is_forbidden_secret_key(k) {
                    return Err(format!(
                        "Preset rejected: contains forbidden credential/secret key '{k}'."
                    ));
                }
                if (k == "terminalShell" || k == "terminal_shell") && !v.is_null() {
                    if let Some(shell) = v.as_str() {
                        validate_terminal_shell_safe(shell)?;
                    }
                }
                let next_path = if path.is_empty() {
                    k.clone()
                } else {
                    format!("{path}.{k}")
                };
                scan_untrusted_json_value(v, &next_path)?;
            }
            Ok(())
        }
        Value::Array(items) => {
            for (idx, item) in items.iter().enumerate() {
                scan_untrusted_json_value(item, &format!("{path}[{idx}]"))?;
            }
            Ok(())
        }
        Value::String(s) => {
            if contains_secret_like_string(s) {
                return Err(format!(
                    "Preset rejected: credential or bearer token pattern detected at '{path}'."
                ));
            }
            Ok(())
        }
        _ => Ok(()),
    }
}

pub fn validate_terminal_shell_safe(shell: &str) -> Result<(), String> {
    let trimmed = shell.trim();
    if trimmed.is_empty() {
        return Ok(());
    }
    if trimmed.len() > 160 {
        return Err("Terminal shell override exceeds 160 characters.".to_string());
    }
    if trimmed.chars().any(|c| {
        c.is_control()
            || matches!(
                c,
                ';' | '&' | '|' | '$' | '`' | '<' | '>' | '"' | '\'' | '\n' | '\r'
            )
    }) {
        return Err(
            "Terminal shell override contains unsafe shell characters or control codes."
                .to_string(),
        );
    }
    Ok(())
}

pub fn validate_untrusted_preset_json(raw_json: &str) -> Result<Value, String> {
    if raw_json.len() as u64 > PRESET_STORE_MAX_BYTES {
        return Err("Preset JSON payload exceeds maximum allowed size.".to_string());
    }
    let parsed: Value =
        serde_json::from_str(raw_json).map_err(|e| format!("Invalid preset JSON: {e}"))?;
    scan_untrusted_json_value(&parsed, "")?;
    Ok(parsed)
}

fn presets_file_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Could not resolve app data directory: {e}"))?;
    Ok(dir.join("workspace-presets.json"))
}

pub fn load_presets_json_from_path(path: &Path) -> Result<Option<String>, String> {
    if !path.exists() {
        return Ok(None);
    }
    let meta = fs::metadata(path).map_err(|e| format!("Failed inspecting presets file: {e}"))?;
    if meta.len() > PRESET_STORE_MAX_BYTES {
        return Err("Presets storage file exceeds maximum allowed size.".to_string());
    }
    let raw = fs::read_to_string(path).map_err(|e| format!("Failed reading presets file: {e}"))?;
    let _ = validate_untrusted_preset_json(&raw)?;
    Ok(Some(raw))
}

pub fn save_presets_json_to_path(path: &Path, raw_json: &str) -> Result<(), String> {
    let _ = validate_untrusted_preset_json(raw_json)?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed creating app data directory: {e}"))?;
    }
    let tmp_path = path.with_extension("json.tmp");
    fs::write(&tmp_path, raw_json.as_bytes())
        .map_err(|e| format!("Failed writing temporary presets file: {e}"))?;
    if let Err(rename_err) = fs::rename(&tmp_path, path) {
        let _ = fs::remove_file(&tmp_path);
        fs::write(path, raw_json.as_bytes())
            .map_err(|e| format!("Failed saving presets ({rename_err}; {e})"))?;
    }
    Ok(())
}

pub fn read_preset_import_from_path(path: &Path) -> Result<String, String> {
    let meta = fs::metadata(path).map_err(|e| format!("Failed inspecting preset file: {e}"))?;
    if !meta.is_file() {
        return Err("Selected preset path is not a regular file.".to_string());
    }
    if meta.len() == 0 {
        return Err("Selected preset file is empty.".to_string());
    }
    if meta.len() > MAX_PRESET_FILE_BYTES {
        return Err(format!(
            "Preset file exceeds the {} KB limit.",
            MAX_PRESET_FILE_BYTES / 1024
        ));
    }
    let raw = fs::read_to_string(path).map_err(|e| format!("Failed reading preset file: {e}"))?;
    let _ = validate_untrusted_preset_json(&raw)?;
    Ok(raw)
}

pub fn write_preset_export_to_path(path: &Path, raw_json: &str) -> Result<(), String> {
    if raw_json.len() as u64 > MAX_PRESET_FILE_BYTES {
        return Err(format!(
            "Exported preset exceeds the {} KB limit.",
            MAX_PRESET_FILE_BYTES / 1024
        ));
    }
    let parsed = validate_untrusted_preset_json(raw_json)?;
    let pretty = serde_json::to_string_pretty(&parsed)
        .map_err(|e| format!("Failed formatting exported preset JSON: {e}"))?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed creating export directory: {e}"))?;
    }
    fs::write(path, pretty.as_bytes()).map_err(|e| format!("Failed writing preset export file: {e}"))
}

#[tauri::command]
pub fn load_workspace_presets(
    app: AppHandle,
    logger: State<'_, DiagnosticLogger>,
) -> Result<Option<String>, String> {
    let path = presets_file_path(&app)?;
    match load_presets_json_from_path(&path) {
        Ok(json) => Ok(json),
        Err(err) => {
            let backup = path.with_extension("corrupt.json");
            let _ = fs::copy(&path, &backup);
            logger.log("WARN", &format!("Resetting invalid saved presets: {err}"));
            Ok(None)
        }
    }
}

#[tauri::command]
pub fn save_workspace_presets(
    app: AppHandle,
    presets_json: String,
    logger: State<'_, DiagnosticLogger>,
) -> Result<(), String> {
    let path = presets_file_path(&app)?;
    save_presets_json_to_path(&path, &presets_json).inspect_err(|err| {
        logger.log("WARN", err);
    })?;
    logger.log("INFO", "Saved workspace workflow presets");
    Ok(())
}

#[tauri::command]
pub fn read_preset_export_file(
    file_path: String,
    logger: State<'_, DiagnosticLogger>,
) -> Result<String, String> {
    let path = PathBuf::from(file_path.trim());
    read_preset_import_from_path(&path).inspect_err(|err| {
        logger.log("WARN", &format!("Rejected preset import file: {err}"));
    })
}

#[tauri::command]
pub fn write_preset_export_file(
    file_path: String,
    preset_json: String,
    logger: State<'_, DiagnosticLogger>,
) -> Result<(), String> {
    let path = PathBuf::from(file_path.trim());
    write_preset_export_to_path(&path, &preset_json).inspect_err(|err| {
        logger.log("WARN", &format!("Failed exporting preset file: {err}"));
    })?;
    logger.log("INFO", "Exported workspace preset file");
    Ok(())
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
        let dir = std::env::temp_dir().join(format!("torqcode_presets_test_{name}_{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn rejects_secret_keys_bearer_tokens_and_unsafe_shell_in_untrusted_presets() {
        assert!(validate_untrusted_preset_json(
            r#"{"format":"torqcode.preset.v1","schemaVersion":1,"preset":{"id":"p1","apiKey":"sk-12345"}}"#
        )
        .is_err());

        assert!(validate_untrusted_preset_json(
            r#"{"format":"torqcode.preset.v1","schemaVersion":1,"preset":{"ai":{"systemPrompt":"Use sk-abcdefghijkl123456"}}}"#
        )
        .is_err());

        assert!(validate_untrusted_preset_json(
            r#"{"format":"torqcode.preset.v1","schemaVersion":1,"preset":{"editorSettings":{"terminalShell":"powershell.exe && calc"}}}"#
        )
        .is_err());

        assert!(validate_untrusted_preset_json(
            r#"{"format":"torqcode.preset.v1","schemaVersion":1,"preset":{"__proto__":{"polluted":true}}}"#
        )
        .is_err());
    }

    #[test]
    fn persists_exports_and_reimports_valid_presets_within_size_limit() {
        let dir = make_temp_dir("io");
        let export_path = dir.join("my-preset.json");
        let sample = r#"{"format":"torqcode.preset.v1","schemaVersion":1,"preset":{"id":"custom-1","name":"Custom","editorSettings":{"terminalShell":"pwsh.exe"}}}"#;

        write_preset_export_to_path(&export_path, sample).unwrap();
        let loaded = read_preset_import_from_path(&export_path).unwrap();
        assert!(loaded.contains("custom-1"));

        let oversized_path = dir.join("huge.json");
        let huge = format!("{{\"data\":\"{}\"}}", "x".repeat((MAX_PRESET_FILE_BYTES + 64) as usize));
        fs::write(&oversized_path, huge).unwrap();
        assert!(read_preset_import_from_path(&oversized_path).is_err());

        let _ = fs::remove_dir_all(&dir);
    }
}
