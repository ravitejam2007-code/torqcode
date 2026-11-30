use crate::logger::DiagnosticLogger;
use keyring::Entry;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use tauri::State;

pub const AI_CREDENTIAL_SERVICE: &str = "com.torqcode.app.ai";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CredentialStatus {
    pub provider_id: String,
    pub configured: bool,
    pub masked_hint: Option<String>,
    pub backend: String,
}

pub fn validate_provider_id(provider_id: &str) -> Result<String, String> {
    let trimmed = provider_id.trim();
    if trimmed.is_empty() || trimmed.len() > 64 {
        return Err("Provider ID must be between 1 and 64 characters.".to_string());
    }
    if !trimmed
        .chars()
        .all(|ch| ch.is_ascii_alphanumeric() || ch == '-' || ch == '_')
    {
        return Err("Provider ID may only contain ASCII letters, digits, '-' and '_'.".to_string());
    }
    Ok(trimmed.to_string())
}

pub fn validate_api_key(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("API key cannot be empty.".to_string());
    }
    if trimmed.chars().any(|ch| ch.is_control()) {
        return Err("API key cannot contain newline or control characters.".to_string());
    }
    Ok(trimmed.to_string())
}

pub fn mask_secret_hint(secret: &str) -> String {
    let chars: Vec<char> = secret.chars().collect();
    if chars.len() >= 8 {
        let suffix: String = chars[chars.len() - 4..].iter().collect();
        format!("••••{suffix}")
    } else {
        "••••••••".to_string()
    }
}

fn account_name(provider_id: &str) -> String {
    format!("provider:{provider_id}")
}

fn is_token_char(ch: char) -> bool {
    ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_' | '.' | '+' | '/' | '=')
}

fn redact_bearer_headers(input: &str) -> String {
    let lower = input.to_ascii_lowercase();
    let bytes = input.as_bytes();
    let mut out = String::with_capacity(input.len());
    let mut cursor = 0usize;

    while let Some(rel_idx) = lower[cursor..].find("bearer ") {
        let match_start = cursor + rel_idx;
        out.push_str(&input[cursor..match_start + "bearer ".len()]);
        let token_start = match_start + "bearer ".len();
        let mut token_end = token_start;
        while token_end < bytes.len() && is_token_char(bytes[token_end] as char) {
            token_end += 1;
        }
        if token_end > token_start {
            out.push_str("[REDACTED]");
            cursor = token_end;
        } else {
            cursor = token_start;
        }
    }
    out.push_str(&input[cursor..]);
    out
}

fn redact_prefixed_tokens(input: &str) -> String {
    const PREFIXES: &[&str] = &["sk-", "gsk_", "xai-", "aiza", "hf_", "tgp_v1_"];
    let mut current = input.to_string();

    for prefix in PREFIXES {
        let lower = current.to_ascii_lowercase();
        let bytes = current.as_bytes();
        let mut out = String::with_capacity(current.len());
        let mut cursor = 0usize;

        while let Some(rel_idx) = lower[cursor..].find(prefix) {
            let start = cursor + rel_idx;
            let boundary_ok = start == 0 || !is_token_char(bytes[start - 1] as char);
            let mut end = start;
            while end < bytes.len() && is_token_char(bytes[end] as char) {
                end += 1;
            }
            if boundary_ok && end.saturating_sub(start) >= 12 {
                out.push_str(&current[cursor..start]);
                out.push_str("[REDACTED]");
                cursor = end;
            } else {
                out.push_str(&current[cursor..start + prefix.len()]);
                cursor = start + prefix.len();
            }
        }
        out.push_str(&current[cursor..]);
        current = out;
    }

    current
}

/// Remove exact known API keys and common bearer/key patterns before logging or showing errors.
pub fn redact_secrets(text: &str, known_secret: Option<&str>) -> String {
    let mut sanitized = text.to_string();
    if let Some(secret) = known_secret {
        let trimmed = secret.trim();
        if !trimmed.is_empty() {
            sanitized = sanitized.replace(trimmed, "[REDACTED]");
        }
    }
    sanitized = redact_bearer_headers(&sanitized);
    redact_prefixed_tokens(&sanitized)
}

/// Detect whether text contains an unredacted bearer token or known API key prefix.
pub fn contains_secret_token(text: &str) -> bool {
    redact_secrets(text, None) != text
}

pub trait SecretStore: Send + Sync {
    fn backend_name(&self) -> &'static str;
    fn set_secret(&self, provider_id: &str, secret: &str) -> Result<(), String>;
    fn get_secret(&self, provider_id: &str) -> Result<Option<String>, String>;
    fn delete_secret(&self, provider_id: &str) -> Result<bool, String>;

    fn status_for(&self, provider_id: &str) -> Result<CredentialStatus, String> {
        let clean_id = validate_provider_id(provider_id)?;
        let secret = self.get_secret(&clean_id)?;
        Ok(match secret {
            Some(val) if !val.trim().is_empty() => CredentialStatus {
                provider_id: clean_id,
                configured: true,
                masked_hint: Some(mask_secret_hint(&val)),
                backend: self.backend_name().to_string(),
            },
            _ => CredentialStatus {
                provider_id: clean_id,
                configured: false,
                masked_hint: None,
                backend: self.backend_name().to_string(),
            },
        })
    }
}

pub struct OsKeyringSecretStore;

impl OsKeyringSecretStore {
    fn entry(provider_id: &str) -> Result<Entry, String> {
        let clean_id = validate_provider_id(provider_id)?;
        Entry::new(AI_CREDENTIAL_SERVICE, &account_name(&clean_id))
            .map_err(|e| format!("Failed initializing OS credential entry: {e}"))
    }
}

impl SecretStore for OsKeyringSecretStore {
    fn backend_name(&self) -> &'static str {
        #[cfg(target_os = "windows")]
        {
            "Windows Credential Manager"
        }
        #[cfg(target_os = "macos")]
        {
            "macOS Keychain"
        }
        #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
        {
            "OS Keyring"
        }
    }

    fn set_secret(&self, provider_id: &str, secret: &str) -> Result<(), String> {
        let clean_secret = validate_api_key(secret)?;
        let entry = Self::entry(provider_id)?;
        entry
            .set_password(&clean_secret)
            .map_err(|err| match err {
                keyring::Error::NoStorageAccess(_) => {
                    "Could not access OS secure credential storage.".to_string()
                }
                keyring::Error::TooLong(_, limit) => {
                    format!("API key exceeds OS credential storage limit ({limit} characters).")
                }
                other => format!("Failed saving credential in OS secure storage: {other}"),
            })
    }

    fn get_secret(&self, provider_id: &str) -> Result<Option<String>, String> {
        let entry = Self::entry(provider_id)?;
        match entry.get_password() {
            Ok(secret) => Ok(Some(secret)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(keyring::Error::NoStorageAccess(_)) => {
                Err("Could not access OS secure credential storage.".to_string())
            }
            Err(keyring::Error::BadEncoding(_)) => {
                Err("Stored credential has unsupported encoding; replace or remove it.".to_string())
            }
            Err(other) => Err(format!("Failed reading OS credential storage: {other}")),
        }
    }

    fn delete_secret(&self, provider_id: &str) -> Result<bool, String> {
        let entry = Self::entry(provider_id)?;
        match entry.delete_credential() {
            Ok(()) => Ok(true),
            Err(keyring::Error::NoEntry) => Ok(false),
            Err(keyring::Error::NoStorageAccess(_)) => {
                Err("Could not access OS secure credential storage.".to_string())
            }
            Err(other) => Err(format!("Failed removing OS credential: {other}")),
        }
    }
}

#[cfg_attr(not(test), allow(dead_code))]
#[derive(Default)]
pub struct MemorySecretStore {
    entries: Mutex<HashMap<String, String>>,
}

impl SecretStore for MemorySecretStore {
    fn backend_name(&self) -> &'static str {
        "In-Memory Test Store"
    }

    fn set_secret(&self, provider_id: &str, secret: &str) -> Result<(), String> {
        let clean_id = validate_provider_id(provider_id)?;
        let clean_secret = validate_api_key(secret)?;
        let mut guard = self
            .entries
            .lock()
            .map_err(|_| "Secret store lock poisoned.".to_string())?;
        guard.insert(clean_id, clean_secret);
        Ok(())
    }

    fn get_secret(&self, provider_id: &str) -> Result<Option<String>, String> {
        let clean_id = validate_provider_id(provider_id)?;
        let guard = self
            .entries
            .lock()
            .map_err(|_| "Secret store lock poisoned.".to_string())?;
        Ok(guard.get(&clean_id).cloned())
    }

    fn delete_secret(&self, provider_id: &str) -> Result<bool, String> {
        let clean_id = validate_provider_id(provider_id)?;
        let mut guard = self
            .entries
            .lock()
            .map_err(|_| "Secret store lock poisoned.".to_string())?;
        Ok(guard.remove(&clean_id).is_some())
    }
}

pub struct AiSecretStoreState {
    pub store: Arc<dyn SecretStore>,
}

impl Default for AiSecretStoreState {
    fn default() -> Self {
        Self {
            store: Arc::new(OsKeyringSecretStore),
        }
    }
}

pub fn save_provider_key_with_store(
    store: &dyn SecretStore,
    logger: &DiagnosticLogger,
    provider_id: &str,
    api_key: &str,
) -> Result<CredentialStatus, String> {
    let clean_id = validate_provider_id(provider_id)?;
    let clean_key = validate_api_key(api_key)?;
    store.set_secret(&clean_id, &clean_key)?;
    logger.log(
        "INFO",
        &format!(
            "Saved AI API key for provider '{clean_id}' in {}",
            store.backend_name()
        ),
    );
    store.status_for(&clean_id)
}

pub fn get_credential_status_with_store(
    store: &dyn SecretStore,
    provider_id: &str,
) -> Result<CredentialStatus, String> {
    store.status_for(provider_id)
}

pub fn delete_provider_key_with_store(
    store: &dyn SecretStore,
    logger: &DiagnosticLogger,
    provider_id: &str,
) -> Result<CredentialStatus, String> {
    let clean_id = validate_provider_id(provider_id)?;
    let removed = store.delete_secret(&clean_id)?;
    logger.log(
        "INFO",
        &format!(
            "{} AI API key for provider '{clean_id}' in {}",
            if removed { "Removed" } else { "Cleared absent" },
            store.backend_name()
        ),
    );
    store.status_for(&clean_id)
}

#[tauri::command]
pub fn save_ai_api_key(
    provider_id: String,
    api_key: String,
    secret_store: State<'_, AiSecretStoreState>,
    logger: State<'_, DiagnosticLogger>,
) -> Result<CredentialStatus, String> {
    save_provider_key_with_store(secret_store.store.as_ref(), &logger, &provider_id, &api_key)
}

#[tauri::command]
pub fn get_ai_credential_status(
    provider_id: String,
    secret_store: State<'_, AiSecretStoreState>,
) -> Result<CredentialStatus, String> {
    get_credential_status_with_store(secret_store.store.as_ref(), &provider_id)
}

#[tauri::command]
pub fn delete_ai_api_key(
    provider_id: String,
    secret_store: State<'_, AiSecretStoreState>,
    logger: State<'_, DiagnosticLogger>,
) -> Result<CredentialStatus, String> {
    delete_provider_key_with_store(secret_store.store.as_ref(), &logger, &provider_id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saves_replaces_and_deletes_secrets_without_exposing_raw_secret() {
        let store = MemorySecretStore::default();
        let logger = DiagnosticLogger::new();

        let initial = get_credential_status_with_store(&store, "openai-compatible").unwrap();
        assert!(!initial.configured);
        assert_eq!(initial.masked_hint, None);

        let raw_key_1 = "sk-test-secret-first-1234";
        let saved =
            save_provider_key_with_store(&store, &logger, "openai-compatible", raw_key_1).unwrap();
        assert!(saved.configured);
        assert_eq!(saved.masked_hint.as_deref(), Some("••••1234"));
        let serialized = serde_json::to_string(&saved).unwrap();
        assert!(!serialized.contains(raw_key_1));
        assert!(!serialized.contains("first"));

        let raw_key_2 = "sk-test-secret-second-9876";
        let replaced =
            save_provider_key_with_store(&store, &logger, "openai-compatible", raw_key_2).unwrap();
        assert!(replaced.configured);
        assert_eq!(replaced.masked_hint.as_deref(), Some("••••9876"));
        assert_eq!(
            store.get_secret("openai-compatible").unwrap().as_deref(),
            Some(raw_key_2)
        );

        let deleted =
            delete_provider_key_with_store(&store, &logger, "openai-compatible").unwrap();
        assert!(!deleted.configured);
        assert_eq!(deleted.masked_hint, None);
        assert_eq!(store.get_secret("openai-compatible").unwrap(), None);
    }

    #[test]
    fn rejects_invalid_provider_ids_and_invalid_api_keys() {
        let store = MemorySecretStore::default();
        let logger = DiagnosticLogger::new();

        assert!(save_provider_key_with_store(&store, &logger, "", "sk-valid12345").is_err());
        assert!(save_provider_key_with_store(&store, &logger, "bad/id", "sk-valid12345").is_err());
        assert!(save_provider_key_with_store(&store, &logger, "openai-compatible", "   ").is_err());
        assert!(
            save_provider_key_with_store(&store, &logger, "openai-compatible", "sk-line1\nline2")
                .is_err()
        );
    }

    #[test]
    fn redacts_exact_keys_bearer_headers_and_prefixed_tokens() {
        let key = "custom-test-credential-xyz99";
        let raw_err = format!(
            "HTTP 401 Authorization: Bearer {key} also echoed sk-testfake1234567890 and tgp_v1_testfake987654 and {key}"
        );
        assert!(contains_secret_token(&raw_err));
        assert!(!contains_secret_token("OpenRouter Production"));
        let redacted = redact_secrets(&raw_err, Some(key));
        assert!(!redacted.contains(key));
        assert!(!redacted.contains("sk-testfake1234567890"));
        assert!(!redacted.contains("tgp_v1_testfake987654"));
        assert!(redacted.contains("Bearer [REDACTED]"));
        assert!(redacted.contains("echoed [REDACTED]"));
    }
}
