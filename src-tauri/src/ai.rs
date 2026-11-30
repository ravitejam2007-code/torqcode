use crate::credentials::{
    contains_secret_token, get_credential_status_with_store, redact_secrets,
    validate_provider_id, AiSecretStoreState, CredentialStatus, SecretStore,
};
use crate::logger::DiagnosticLogger;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::future::Future;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Manager, State};
use tokio::sync::oneshot;
use url::Url;

pub const OPENAI_PROVIDER_ID: &str = "openai";
pub const OPENAI_COMPATIBLE_PROVIDER_ID: &str = "openai-compatible";
pub const DEFAULT_PROVIDER_ID: &str = OPENAI_PROVIDER_ID;
pub const DEFAULT_DISPLAY_NAME: &str = "OpenAI";
pub const DEFAULT_BASE_URL: &str = "https://api.openai.com/v1";
pub const DEFAULT_MODEL: &str = "gpt-4o-mini";
pub const REQUEST_TIMEOUT_SECS: u64 = 60;
pub const MAX_CHAT_MESSAGES: usize = 100;

fn default_provider_id() -> String {
    DEFAULT_PROVIDER_ID.to_string()
}

fn default_base_url() -> String {
    DEFAULT_BASE_URL.to_string()
}

fn default_model() -> String {
    DEFAULT_MODEL.to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AiProviderConfig {
    #[serde(default = "default_provider_id")]
    pub provider_id: String,
    #[serde(default)]
    pub display_name: String,
    #[serde(default = "default_base_url")]
    pub base_url: String,
    #[serde(default = "default_model")]
    pub model: String,
    #[serde(default)]
    pub system_prompt: String,
    #[serde(default)]
    pub temperature: Option<f32>,
}

impl Default for AiProviderConfig {
    fn default() -> Self {
        Self {
            provider_id: DEFAULT_PROVIDER_ID.to_string(),
            display_name: DEFAULT_DISPLAY_NAME.to_string(),
            base_url: DEFAULT_BASE_URL.to_string(),
            model: DEFAULT_MODEL.to_string(),
            system_prompt: String::new(),
            temperature: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AiConfigBundle {
    pub config: AiProviderConfig,
    pub credential: CredentialStatus,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AiChatMessageInput {
    pub role: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AiChatRequest {
    pub request_id: String,
    pub config: AiProviderConfig,
    pub messages: Vec<AiChatMessageInput>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AiUsage {
    pub prompt_tokens: Option<u64>,
    pub completion_tokens: Option<u64>,
    pub total_tokens: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AiChatResponse {
    pub content: String,
    pub model: String,
    pub finish_reason: Option<String>,
    pub usage: Option<AiUsage>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AiCommandError {
    pub code: String,
    pub message: String,
    pub status_code: Option<u16>,
}

impl AiCommandError {
    pub fn new(code: &str, message: impl Into<String>, status_code: Option<u16>) -> Self {
        Self {
            code: code.to_string(),
            message: redact_secrets(&message.into(), None),
            status_code,
        }
    }

    pub fn redacted(
        code: &str,
        message: impl Into<String>,
        status_code: Option<u16>,
        secret: Option<&str>,
    ) -> Self {
        Self {
            code: code.to_string(),
            message: redact_secrets(&message.into(), secret),
            status_code,
        }
    }

    pub fn to_wire_string(&self) -> String {
        serde_json::to_string(self).unwrap_or_else(|_| self.message.clone())
    }
}

pub struct AiState {
    pub client: reqwest::Client,
    active_requests: Mutex<HashMap<String, oneshot::Sender<()>>>,
}

impl Default for AiState {
    fn default() -> Self {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(REQUEST_TIMEOUT_SECS))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());
        Self {
            client,
            active_requests: Mutex::new(HashMap::new()),
        }
    }
}

struct RequestCleanupGuard<'a> {
    map: &'a Mutex<HashMap<String, oneshot::Sender<()>>>,
    request_id: String,
}

impl Drop for RequestCleanupGuard<'_> {
    fn drop(&mut self) {
        if let Ok(mut guard) = self.map.lock() {
            guard.remove(&self.request_id);
        }
    }
}

pub fn validate_endpoint_url(raw_url: &str) -> Result<String, AiCommandError> {
    let trimmed_url = raw_url.trim();
    if trimmed_url.is_empty() {
        return Err(AiCommandError::new(
            "CONFIGURATION_INVALID",
            "API Base URL is required.",
            None,
        ));
    }
    if trimmed_url.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err(AiCommandError::new(
            "CONFIGURATION_INVALID",
            "API Base URL cannot contain spaces or control characters.",
            None,
        ));
    }
    if contains_secret_token(trimmed_url) {
        return Err(AiCommandError::new(
            "CONFIGURATION_INVALID",
            "API Base URL must not contain an API key or bearer token.",
            None,
        ));
    }

    let parsed = Url::parse(trimmed_url).map_err(|_| {
        AiCommandError::new(
            "CONFIGURATION_INVALID",
            "API Base URL must be a valid URL (for example, https://api.openai.com/v1).",
            None,
        )
    })?;
    if !matches!(parsed.scheme(), "https" | "http") {
        return Err(AiCommandError::new(
            "CONFIGURATION_INVALID",
            "API Base URL must start with https:// or http://.",
            None,
        ));
    }
    if parsed.host_str().is_none() {
        return Err(AiCommandError::new(
            "CONFIGURATION_INVALID",
            "API Base URL must include a hostname.",
            None,
        ));
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err(AiCommandError::new(
            "CONFIGURATION_INVALID",
            "API Base URL must not embed credentials.",
            None,
        ));
    }
    if parsed.query().is_some()
        || parsed.fragment().is_some()
        || trimmed_url.contains('?')
        || trimmed_url.contains('#')
    {
        return Err(AiCommandError::new(
            "CONFIGURATION_INVALID",
            "API Base URL must not contain query parameters or URL fragments.",
            None,
        ));
    }

    Ok(parsed.as_str().trim_end_matches('/').to_string())
}

pub fn validate_and_normalize_config(raw: &AiProviderConfig) -> Result<AiProviderConfig, AiCommandError> {
    let provider_id = validate_provider_id(&raw.provider_id)
        .map_err(|e| AiCommandError::new("CONFIGURATION_INVALID", e, None))?;
    if !matches!(
        provider_id.as_str(),
        OPENAI_PROVIDER_ID | OPENAI_COMPATIBLE_PROVIDER_ID
    ) {
        return Err(AiCommandError::new(
            "CONFIGURATION_INVALID",
            format!("Unsupported backend AI provider '{provider_id}'."),
            None,
        ));
    }

    let raw_display_name = raw.display_name.trim().to_string();
    let display_name = if raw_display_name.is_empty() {
        if provider_id == OPENAI_COMPATIBLE_PROVIDER_ID {
            return Err(AiCommandError::new(
                "CONFIGURATION_INVALID",
                "Provider display name is required.",
                None,
            ));
        }
        DEFAULT_DISPLAY_NAME.to_string()
    } else {
        if raw_display_name.chars().count() > 64 {
            return Err(AiCommandError::new(
                "CONFIGURATION_INVALID",
                "Provider display name must be 64 characters or fewer.",
                None,
            ));
        }
        if raw_display_name.chars().any(|c| c.is_control()) {
            return Err(AiCommandError::new(
                "CONFIGURATION_INVALID",
                "Provider display name contains invalid control characters.",
                None,
            ));
        }
        if contains_secret_token(&raw_display_name) {
            return Err(AiCommandError::new(
                "CONFIGURATION_INVALID",
                "Provider display name cannot contain an API key or bearer token.",
                None,
            ));
        }
        raw_display_name
    };

    let normalized_url = validate_endpoint_url(&raw.base_url)?;

    let model = raw.model.trim().to_string();
    if model.is_empty() {
        return Err(AiCommandError::new(
            "CONFIGURATION_INVALID",
            "Model ID is required.",
            None,
        ));
    }
    if model.chars().count() > 160 {
        return Err(AiCommandError::new(
            "CONFIGURATION_INVALID",
            "Model ID must be 160 characters or fewer.",
            None,
        ));
    }
    if model.chars().any(|c| c.is_control()) {
        return Err(AiCommandError::new(
            "CONFIGURATION_INVALID",
            "Model ID contains invalid characters.",
            None,
        ));
    }
    if contains_secret_token(&model) {
        return Err(AiCommandError::new(
            "CONFIGURATION_INVALID",
            "Model ID cannot contain an API key or bearer token.",
            None,
        ));
    }

    if let Some(temp) = raw.temperature {
        if !temp.is_finite() || !(0.0..=2.0).contains(&temp) {
            return Err(AiCommandError::new(
                "CONFIGURATION_INVALID",
                "Temperature must be between 0.0 and 2.0.",
                None,
            ));
        }
    }

    Ok(AiProviderConfig {
        provider_id,
        display_name,
        base_url: normalized_url,
        model,
        system_prompt: raw.system_prompt.trim().to_string(),
        temperature: raw.temperature,
    })
}

pub fn build_chat_completions_url(base_url: &str) -> Result<String, AiCommandError> {
    let normalized = validate_endpoint_url(base_url)?;
    let mut parsed = Url::parse(&normalized).map_err(|_| {
        AiCommandError::new("CONFIGURATION_INVALID", "Invalid API Base URL.", None)
    })?;
    let trimmed_path = parsed.path().trim_end_matches('/').to_string();
    let final_path = if trimmed_path.ends_with("/chat/completions") {
        trimmed_path
    } else if trimmed_path.is_empty() {
        "/chat/completions".to_string()
    } else {
        format!("{trimmed_path}/chat/completions")
    };
    parsed.set_path(&final_path);
    Ok(parsed.to_string())
}

pub fn validate_chat_messages(
    messages: &[AiChatMessageInput],
) -> Result<Vec<AiChatMessageInput>, AiCommandError> {
    if messages.is_empty() {
        return Err(AiCommandError::new(
            "CONFIGURATION_INVALID",
            "Enter a prompt message before sending.",
            None,
        ));
    }
    if messages.len() > MAX_CHAT_MESSAGES {
        return Err(AiCommandError::new(
            "CONFIGURATION_INVALID",
            format!("Conversation exceeds the {MAX_CHAT_MESSAGES}-message per-request limit."),
            None,
        ));
    }

    let mut clean = Vec::with_capacity(messages.len());
    let mut has_user_message = false;

    for msg in messages {
        let role = msg.role.trim().to_ascii_lowercase();
        if !matches!(role.as_str(), "system" | "user" | "assistant") {
            return Err(AiCommandError::new(
                "CONFIGURATION_INVALID",
                format!("Unsupported message role '{}'.", msg.role),
                None,
            ));
        }
        let content = msg.content.trim().to_string();
        if content.is_empty() {
            return Err(AiCommandError::new(
                "CONFIGURATION_INVALID",
                "Messages cannot be empty.",
                None,
            ));
        }
        if role == "user" {
            has_user_message = true;
        }
        clean.push(AiChatMessageInput { role, content });
    }

    if !has_user_message {
        return Err(AiCommandError::new(
            "CONFIGURATION_INVALID",
            "Conversation must include at least one user prompt.",
            None,
        ));
    }

    Ok(clean)
}

pub fn load_ai_config_from_path(path: &Path) -> Result<AiProviderConfig, String> {
    if !path.exists() {
        return Ok(AiProviderConfig::default());
    }
    let raw = fs::read_to_string(path).map_err(|e| format!("Failed reading AI config: {e}"))?;
    let mut parsed: AiProviderConfig =
        serde_json::from_str(&raw).map_err(|e| format!("Invalid AI config JSON: {e}"))?;
    if parsed.display_name.trim().is_empty() {
        parsed.display_name = if parsed.provider_id.trim() == OPENAI_COMPATIBLE_PROVIDER_ID {
            "OpenAI-Compatible".to_string()
        } else {
            DEFAULT_DISPLAY_NAME.to_string()
        };
    }
    validate_and_normalize_config(&parsed).map_err(|e| e.message)
}

pub fn save_ai_config_to_path(
    path: &Path,
    config: &AiProviderConfig,
) -> Result<AiProviderConfig, String> {
    let clean = validate_and_normalize_config(config).map_err(|e| e.message)?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed creating app data directory: {e}"))?;
    }
    let json = serde_json::to_string_pretty(&clean)
        .map_err(|e| format!("Failed serializing AI config: {e}"))?;
    let tmp_path = path.with_extension("json.tmp");
    fs::write(&tmp_path, json.as_bytes())
        .map_err(|e| format!("Failed writing temporary AI config file: {e}"))?;
    if let Err(rename_err) = fs::rename(&tmp_path, path) {
        let _ = fs::remove_file(&tmp_path);
        fs::write(path, json.as_bytes())
            .map_err(|e| format!("Failed saving AI config ({rename_err}; {e})"))?;
    }
    Ok(clean)
}

fn ai_config_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Could not resolve app data directory: {e}"))?;
    Ok(dir.join("ai-config.json"))
}

#[derive(Serialize)]
struct OpenAiChatPayload {
    model: String,
    messages: Vec<AiChatMessageInput>,
    #[serde(skip_serializing_if = "Option::is_none")]
    temperature: Option<f32>,
}

#[derive(Deserialize)]
struct OpenAiResponseEnvelope {
    model: Option<String>,
    choices: Option<Vec<OpenAiChoice>>,
    usage: Option<OpenAiUsageEnvelope>,
}

#[derive(Deserialize)]
struct OpenAiChoice {
    message: Option<OpenAiResponseMessage>,
    finish_reason: Option<String>,
}

#[derive(Deserialize)]
struct OpenAiResponseMessage {
    content: Option<serde_json::Value>,
    refusal: Option<String>,
}

#[derive(Deserialize)]
struct OpenAiUsageEnvelope {
    prompt_tokens: Option<u64>,
    completion_tokens: Option<u64>,
    total_tokens: Option<u64>,
}

fn extract_message_text(msg: &OpenAiResponseMessage) -> Option<String> {
    if let Some(ref content) = msg.content {
        match content {
            serde_json::Value::String(text) => {
                if !text.trim().is_empty() {
                    return Some(text.clone());
                }
            }
            serde_json::Value::Array(parts) => {
                let mut combined = String::new();
                for part in parts {
                    if let Some(text) = part.get("text").and_then(|v| v.as_str()) {
                        if !combined.is_empty() {
                            combined.push('\n');
                        }
                        combined.push_str(text);
                    }
                }
                if !combined.trim().is_empty() {
                    return Some(combined);
                }
            }
            _ => {}
        }
    }

    msg.refusal
        .as_ref()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

pub fn parse_openai_chat_response(
    raw_body: &str,
    fallback_model: &str,
    secret: Option<&str>,
) -> Result<AiChatResponse, AiCommandError> {
    let raw_json: serde_json::Value = serde_json::from_str(raw_body).map_err(|_| {
        AiCommandError::redacted(
            "INVALID_RESPONSE",
            "AI provider returned malformed JSON.",
            None,
            secret,
        )
    })?;

    if raw_json.get("choices").is_none() {
        if let Some(err_msg) = raw_json
            .get("error")
            .and_then(|e| e.get("message"))
            .and_then(|m| m.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            return Err(AiCommandError::redacted(
                "PROVIDER_ERROR",
                format!("AI provider returned an error: {err_msg}"),
                None,
                secret,
            ));
        }
    }

    let envelope: OpenAiResponseEnvelope = serde_json::from_value(raw_json).map_err(|_| {
        AiCommandError::redacted(
            "INVALID_RESPONSE",
            "AI provider returned an unexpected response structure.",
            None,
            secret,
        )
    })?;

    let choices = envelope.choices.unwrap_or_default();
    let first = choices.first().ok_or_else(|| {
        AiCommandError::new(
            "INVALID_RESPONSE",
            "AI provider returned no completion choices.",
            None,
        )
    })?;

    let message = first.message.as_ref().ok_or_else(|| {
        AiCommandError::new(
            "INVALID_RESPONSE",
            "AI provider choice is missing a message payload.",
            None,
        )
    })?;

    let content = extract_message_text(message).ok_or_else(|| {
        AiCommandError::new(
            "INVALID_RESPONSE",
            "AI provider returned an empty assistant response.",
            None,
        )
    })?;

    let usage = envelope.usage.map(|u| AiUsage {
        prompt_tokens: u.prompt_tokens,
        completion_tokens: u.completion_tokens,
        total_tokens: u.total_tokens,
    });

    Ok(AiChatResponse {
        content,
        model: envelope
            .model
            .filter(|m| !m.trim().is_empty())
            .unwrap_or_else(|| fallback_model.to_string()),
        finish_reason: first.finish_reason.clone(),
        usage,
    })
}

fn extract_error_detail(raw_body: &str) -> Option<String> {
    let val = serde_json::from_str::<serde_json::Value>(raw_body).ok()?;
    let candidate = val
        .get("error")
        .and_then(|e| e.get("message"))
        .and_then(|m| m.as_str())
        .or_else(|| val.get("error").and_then(|e| e.as_str()))
        .or_else(|| val.get("message").and_then(|m| m.as_str()))
        .or_else(|| val.get("detail").and_then(|d| d.as_str()))?;
    let trimmed = candidate.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed.chars().take(300).collect())
    }
}

fn map_http_error(status: u16, raw_body: &str, api_key: &str) -> AiCommandError {
    let detail = extract_error_detail(raw_body);

    match status {
        401 => AiCommandError::redacted(
            "AUTH_ERROR",
            match detail {
                Some(msg) => format!(
                    "Authentication failed (HTTP 401): {msg}. Verify or replace your stored API key."
                ),
                None => "Authentication failed (HTTP 401). Verify or replace your stored API key."
                    .to_string(),
            },
            Some(status),
            Some(api_key),
        ),
        403 => AiCommandError::redacted(
            "AUTH_ERROR",
            match detail {
                Some(msg) => format!(
                    "Access forbidden (HTTP 403): {msg}. Verify API key permissions and model access."
                ),
                None => "Access forbidden (HTTP 403). Verify API key permissions and model access."
                    .to_string(),
            },
            Some(status),
            Some(api_key),
        ),
        400 | 422 => AiCommandError::redacted(
            "PROVIDER_ERROR",
            match detail {
                Some(msg) => format!("Request rejected by provider (HTTP {status}): {msg}"),
                None => format!(
                    "Request rejected by provider (HTTP {status}). Verify Model ID and parameters."
                ),
            },
            Some(status),
            Some(api_key),
        ),
        404 => AiCommandError::redacted(
            "PROVIDER_ERROR",
            match detail {
                Some(msg) => format!("Endpoint or model not found (HTTP 404): {msg}"),
                None => "Endpoint or model not found (HTTP 404). Check API Base URL and Model ID."
                    .to_string(),
            },
            Some(status),
            Some(api_key),
        ),
        429 => AiCommandError::redacted(
            "RATE_LIMITED",
            match detail {
                Some(msg) => format!("Rate limit or quota exceeded (HTTP 429): {msg}"),
                None => "Rate limit or quota exceeded (HTTP 429). Wait and retry.".to_string(),
            },
            Some(status),
            Some(api_key),
        ),
        _ => AiCommandError::redacted(
            "PROVIDER_ERROR",
            match detail {
                Some(msg) => format!("Provider returned HTTP {status}: {msg}"),
                None => format!("Provider returned HTTP {status}."),
            },
            Some(status),
            Some(api_key),
        ),
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum HttpTransportError {
    Timeout,
    Connect(String),
    Other(String),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HttpTransportResponse {
    pub status: u16,
    pub body: String,
}

pub trait HttpPostTransport: Send + Sync {
    fn execute<'a>(
        &'a self,
        request: reqwest::Request,
    ) -> Pin<Box<dyn Future<Output = Result<HttpTransportResponse, HttpTransportError>> + Send + 'a>>;
}

pub struct ReqwestHttpTransport {
    client: reqwest::Client,
}

impl ReqwestHttpTransport {
    pub fn new(client: reqwest::Client) -> Self {
        Self { client }
    }
}

impl HttpPostTransport for ReqwestHttpTransport {
    fn execute<'a>(
        &'a self,
        request: reqwest::Request,
    ) -> Pin<Box<dyn Future<Output = Result<HttpTransportResponse, HttpTransportError>> + Send + 'a>> {
        Box::pin(async move {
            let response = self.client.execute(request).await.map_err(|err| {
                if err.is_timeout() {
                    HttpTransportError::Timeout
                } else if err.is_connect() {
                    HttpTransportError::Connect(err.to_string())
                } else {
                    HttpTransportError::Other(err.to_string())
                }
            })?;
            let status = response.status().as_u16();
            let body = response
                .text()
                .await
                .map_err(|err| HttpTransportError::Other(format!("Failed reading body: {err}")))?;
            Ok(HttpTransportResponse { status, body })
        })
    }
}

fn build_openai_http_request(
    client: &reqwest::Client,
    endpoint: &str,
    api_key: &str,
    payload: &OpenAiChatPayload,
) -> Result<reqwest::Request, AiCommandError> {
    client
        .post(endpoint)
        .bearer_auth(api_key)
        .header("Accept", "application/json")
        .json(payload)
        .build()
        .map_err(|err| {
            AiCommandError::redacted(
                "CONFIGURATION_INVALID",
                format!("Failed building AI HTTP request: {err}"),
                None,
                Some(api_key),
            )
        })
}

pub async fn send_chat_with_store(
    client: &reqwest::Client,
    store: &dyn SecretStore,
    logger: &DiagnosticLogger,
    request: AiChatRequest,
    cancel_rx: Option<oneshot::Receiver<()>>,
) -> Result<AiChatResponse, AiCommandError> {
    let transport = ReqwestHttpTransport::new(client.clone());
    send_chat_with_store_and_transport(client, &transport, store, logger, request, cancel_rx).await
}

pub async fn send_chat_with_store_and_transport(
    client: &reqwest::Client,
    transport: &dyn HttpPostTransport,
    store: &dyn SecretStore,
    logger: &DiagnosticLogger,
    request: AiChatRequest,
    cancel_rx: Option<oneshot::Receiver<()>>,
) -> Result<AiChatResponse, AiCommandError> {
    let config = validate_and_normalize_config(&request.config)?;
    let endpoint = build_chat_completions_url(&config.base_url)?;
    let mut outbound_messages = validate_chat_messages(&request.messages)?;

    if !config.system_prompt.is_empty()
        && outbound_messages
            .first()
            .map(|m| m.role != "system")
            .unwrap_or(true)
    {
        outbound_messages.insert(
            0,
            AiChatMessageInput {
                role: "system".to_string(),
                content: config.system_prompt.clone(),
            },
        );
    }

    let api_key = store
        .get_secret(&config.provider_id)
        .map_err(|e| AiCommandError::new("CONFIGURATION_INVALID", e, None))?
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| {
            AiCommandError::new(
                "CONFIGURATION_INVALID",
                format!(
                    "No API key configured for '{}'. Open Settings -> AI Provider to add a valid key.",
                    config.display_name
                ),
                None,
            )
        })?;

    let payload = OpenAiChatPayload {
        model: config.model.clone(),
        messages: outbound_messages,
        temperature: config.temperature,
    };

    let http_request = build_openai_http_request(client, &endpoint, &api_key, &payload)?;

    let host_label = Url::parse(&endpoint)
        .ok()
        .and_then(|u| u.host_str().map(|s| s.to_string()))
        .unwrap_or_else(|| "provider".to_string());

    logger.log(
        "INFO",
        &format!(
            "AI chat request started (provider={}, model={}, messages={})",
            config.provider_id,
            config.model,
            payload.messages.len()
        ),
    );

    let send_fut = transport.execute(http_request);

    let response = if let Some(rx) = cancel_rx {
        tokio::select! {
            biased;
            _ = rx => {
                logger.log("INFO", "AI chat request cancelled by user");
                return Err(AiCommandError::new("CANCELLED", "AI request cancelled.", None));
            }
            res = send_fut => res
        }
    } else {
        send_fut.await
    }
    .map_err(|err| {
        let safe_err = match err {
            HttpTransportError::Timeout => AiCommandError::new(
                "NETWORK_ERROR",
                format!("AI request to {host_label} timed out after {REQUEST_TIMEOUT_SECS}s."),
                None,
            ),
            HttpTransportError::Connect(_) => AiCommandError::redacted(
                "NETWORK_ERROR",
                format!("Could not connect to AI provider at {host_label}."),
                None,
                Some(&api_key),
            ),
            HttpTransportError::Other(msg) => AiCommandError::redacted(
                "NETWORK_ERROR",
                format!("Network failure reaching AI provider ({host_label}): {msg}"),
                None,
                Some(&api_key),
            ),
        };
        logger.log("WARN", &format!("AI network error: {}", safe_err.message));
        safe_err
    })?;

    if !(200..300).contains(&response.status) {
        let mapped = map_http_error(response.status, &response.body, &api_key);
        logger.log(
            "WARN",
            &format!("AI provider error (code={}): {}", mapped.code, mapped.message),
        );
        return Err(mapped);
    }

    let parsed = parse_openai_chat_response(&response.body, &config.model, Some(&api_key))?;
    logger.log(
        "INFO",
        &format!("AI chat request completed (model={})", parsed.model),
    );
    Ok(parsed)
}

pub fn load_config_bundle_from_path(
    config_path: Option<&Path>,
    store: &dyn SecretStore,
    logger: &DiagnosticLogger,
) -> AiConfigBundle {
    let loaded_from_file = config_path
        .filter(|path| path.exists())
        .and_then(|path| match load_ai_config_from_path(path) {
            Ok(cfg) => Some(cfg),
            Err(err) => {
                logger.log("WARN", &format!("Using default AI config: {err}"));
                None
            }
        });

    let config = match loaded_from_file {
        Some(cfg) => cfg,
        None => {
            let has_openai_key = store
                .get_secret(OPENAI_PROVIDER_ID)
                .ok()
                .flatten()
                .map(|s| !s.trim().is_empty())
                .unwrap_or(false);
            let has_legacy_compatible_key = if has_openai_key {
                false
            } else {
                store
                    .get_secret(OPENAI_COMPATIBLE_PROVIDER_ID)
                    .ok()
                    .flatten()
                    .map(|s| !s.trim().is_empty())
                    .unwrap_or(false)
            };

            if has_legacy_compatible_key {
                AiProviderConfig {
                    provider_id: OPENAI_COMPATIBLE_PROVIDER_ID.to_string(),
                    display_name: "OpenAI-Compatible".to_string(),
                    base_url: DEFAULT_BASE_URL.to_string(),
                    model: DEFAULT_MODEL.to_string(),
                    system_prompt: String::new(),
                    temperature: None,
                }
            } else {
                AiProviderConfig::default()
            }
        }
    };

    let credential = get_credential_status_with_store(store, &config.provider_id).unwrap_or_else(
        |_| CredentialStatus {
            provider_id: config.provider_id.clone(),
            configured: false,
            masked_hint: None,
            backend: store.backend_name().to_string(),
        },
    );

    AiConfigBundle { config, credential }
}

#[tauri::command]
pub fn load_ai_config(
    app: AppHandle,
    secret_store: State<'_, AiSecretStoreState>,
    logger: State<'_, DiagnosticLogger>,
) -> AiConfigBundle {
    let path = ai_config_path(&app).ok();
    load_config_bundle_from_path(path.as_deref(), secret_store.store.as_ref(), &logger)
}

#[tauri::command]
pub fn save_ai_config(
    app: AppHandle,
    config: AiProviderConfig,
    secret_store: State<'_, AiSecretStoreState>,
    logger: State<'_, DiagnosticLogger>,
) -> Result<AiConfigBundle, String> {
    let path = ai_config_path(&app)?;
    let saved = save_ai_config_to_path(&path, &config).inspect_err(|e| {
        logger.log("ERROR", e);
    })?;
    logger.log(
        "INFO",
        &format!(
            "Saved AI config (provider={}, name={}, model={})",
            saved.provider_id, saved.display_name, saved.model
        ),
    );
    let credential =
        get_credential_status_with_store(secret_store.store.as_ref(), &saved.provider_id)?;
    Ok(AiConfigBundle {
        config: saved,
        credential,
    })
}

#[tauri::command]
pub async fn send_ai_chat(
    request: AiChatRequest,
    secret_store: State<'_, AiSecretStoreState>,
    ai_state: State<'_, AiState>,
    logger: State<'_, DiagnosticLogger>,
) -> Result<AiChatResponse, String> {
    let request_id = request.request_id.trim().to_string();
    if request_id.is_empty() {
        return Err(
            AiCommandError::new("CONFIGURATION_INVALID", "Request ID is required.", None)
                .to_wire_string(),
        );
    }

    let (cancel_tx, cancel_rx) = oneshot::channel();
    {
        let mut guard = ai_state.active_requests.lock().map_err(|_| {
            AiCommandError::new("UNKNOWN", "AI request tracking lock poisoned.", None)
                .to_wire_string()
        })?;
        guard.insert(request_id.clone(), cancel_tx);
    }
    let _cleanup = RequestCleanupGuard {
        map: &ai_state.active_requests,
        request_id,
    };

    send_chat_with_store(
        &ai_state.client,
        secret_store.store.as_ref(),
        &logger,
        request,
        Some(cancel_rx),
    )
    .await
    .map_err(|err| err.to_wire_string())
}

#[tauri::command]
pub fn cancel_ai_chat(request_id: String, ai_state: State<'_, AiState>) -> Result<(), String> {
    if let Ok(mut guard) = ai_state.active_requests.lock() {
        if let Some(tx) = guard.remove(request_id.trim()) {
            let _ = tx.send(());
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::credentials::MemorySecretStore;
    use std::sync::Arc;

    struct CapturedHttpRequest {
        url: String,
        method: String,
        auth_header: Option<String>,
        body_text: String,
    }

    struct MockHttpTransport {
        outcome: Result<HttpTransportResponse, HttpTransportError>,
        delay_ms: u64,
        captured: Arc<Mutex<Vec<CapturedHttpRequest>>>,
    }

    impl MockHttpTransport {
        fn ok(status: u16, body: String) -> (Self, Arc<Mutex<Vec<CapturedHttpRequest>>>) {
            let captured = Arc::new(Mutex::new(Vec::new()));
            (
                Self {
                    outcome: Ok(HttpTransportResponse { status, body }),
                    delay_ms: 0,
                    captured: Arc::clone(&captured),
                },
                captured,
            )
        }

        fn err(
            outcome: HttpTransportError,
            delay_ms: u64,
        ) -> (Self, Arc<Mutex<Vec<CapturedHttpRequest>>>) {
            let captured = Arc::new(Mutex::new(Vec::new()));
            (
                Self {
                    outcome: Err(outcome),
                    delay_ms,
                    captured: Arc::clone(&captured),
                },
                captured,
            )
        }
    }

    impl HttpPostTransport for MockHttpTransport {
        fn execute<'a>(
            &'a self,
            request: reqwest::Request,
        ) -> Pin<
            Box<dyn Future<Output = Result<HttpTransportResponse, HttpTransportError>> + Send + 'a>,
        > {
            let url = request.url().to_string();
            let method = request.method().to_string();
            let auth_header = request
                .headers()
                .get("authorization")
                .and_then(|v| v.to_str().ok())
                .map(|s| s.to_string());
            let body_text = request
                .body()
                .and_then(|b| b.as_bytes())
                .map(|bytes| String::from_utf8_lossy(bytes).into_owned())
                .unwrap_or_default();
            if let Ok(mut guard) = self.captured.lock() {
                guard.push(CapturedHttpRequest {
                    url,
                    method,
                    auth_header,
                    body_text,
                });
            }
            let outcome = self.outcome.clone();
            let delay_ms = self.delay_ms;
            Box::pin(async move {
                if delay_ms > 0 {
                    tokio::time::sleep(Duration::from_millis(delay_ms)).await;
                }
                outcome
            })
        }
    }

    fn test_http_client() -> reqwest::Client {
        reqwest::Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(10))
            .build()
            .unwrap()
    }

    #[test]
    fn validates_config_and_rejects_embedded_secret_fields() {
        let openai_valid = validate_and_normalize_config(&AiProviderConfig {
            provider_id: "openai".to_string(),
            display_name: "".to_string(),
            base_url: "https://api.openai.com/v1/".to_string(),
            model: " gpt-4o-mini ".to_string(),
            system_prompt: "  Be concise ".to_string(),
            temperature: Some(0.2),
        })
        .unwrap();
        assert_eq!(openai_valid.display_name, "OpenAI");
        assert_eq!(openai_valid.base_url, "https://api.openai.com/v1");
        assert_eq!(openai_valid.model, "gpt-4o-mini");

        let compat_valid = validate_and_normalize_config(&AiProviderConfig {
            provider_id: "openai-compatible".to_string(),
            display_name: "  OpenRouter  ".to_string(),
            base_url: "https://openrouter.ai/api/v1/".to_string(),
            model: " openai/gpt-4o-mini ".to_string(),
            system_prompt: "".to_string(),
            temperature: None,
        })
        .unwrap();
        assert_eq!(compat_valid.display_name, "OpenRouter");
        assert_eq!(compat_valid.base_url, "https://openrouter.ai/api/v1");

        // OpenAI-compatible requires a non-empty display name.
        assert!(validate_and_normalize_config(&AiProviderConfig {
            provider_id: "openai-compatible".to_string(),
            display_name: "   ".to_string(),
            base_url: "https://openrouter.ai/api/v1".to_string(),
            model: "openai/gpt-4o-mini".to_string(),
            ..Default::default()
        })
        .is_err());

        // Reject unsupported provider ID.
        assert!(validate_and_normalize_config(&AiProviderConfig {
            provider_id: "unsupported-provider".to_string(),
            ..Default::default()
        })
        .is_err());

        assert!(validate_and_normalize_config(&AiProviderConfig {
            base_url: "ftp://example.com".to_string(),
            ..Default::default()
        })
        .is_err());

        assert!(validate_and_normalize_config(&AiProviderConfig {
            base_url: "https://user:pass@api.openai.com/v1".to_string(),
            ..Default::default()
        })
        .is_err());

        assert!(validate_and_normalize_config(&AiProviderConfig {
            base_url: "https://api.openai.com/v1?key=abc".to_string(),
            ..Default::default()
        })
        .is_err());

        assert!(validate_and_normalize_config(&AiProviderConfig {
            display_name: "sk-test-token-in-name-123456".to_string(),
            ..Default::default()
        })
        .is_err());

        assert!(validate_and_normalize_config(&AiProviderConfig {
            model: "   ".to_string(),
            ..Default::default()
        })
        .is_err());

        assert!(validate_and_normalize_config(&AiProviderConfig {
            model: "Bearer testtokenvalue123456".to_string(),
            ..Default::default()
        })
        .is_err());

        assert!(validate_and_normalize_config(&AiProviderConfig {
            temperature: Some(2.5),
            ..Default::default()
        })
        .is_err());

        // Strict schema must refuse accidental apiKey persistence in config JSON.
        let bad_json = r#"{"providerId":"openai-compatible","displayName":"Custom","baseUrl":"https://example.invalid/v1","model":"model-1","apiKey":"test-leak"}"#;
        assert!(serde_json::from_str::<AiProviderConfig>(bad_json).is_err());
    }

    #[test]
    fn builds_chat_completions_endpoint_without_duplicating_suffix() {
        assert_eq!(
            build_chat_completions_url("https://api.openai.com/v1").unwrap(),
            "https://api.openai.com/v1/chat/completions"
        );
        assert_eq!(
            build_chat_completions_url("https://api.openai.com/v1/chat/completions").unwrap(),
            "https://api.openai.com/v1/chat/completions"
        );
        assert_eq!(
            build_chat_completions_url("https://openrouter.ai/api/v1").unwrap(),
            "https://openrouter.ai/api/v1/chat/completions"
        );
        assert_eq!(
            build_chat_completions_url("https://api.groq.com/openai/v1").unwrap(),
            "https://api.groq.com/openai/v1/chat/completions"
        );
        assert_eq!(
            build_chat_completions_url("https://api.deepseek.com").unwrap(),
            "https://api.deepseek.com/chat/completions"
        );
        assert!(build_chat_completions_url("https://example.invalid/v1?x=1").is_err());
    }

    #[test]
    fn parses_openai_responses_errors_and_persists_non_secret_config() {
        let ok_json = serde_json::json!({
            "model": "gpt-4.1-mini",
            "choices": [{
                "finish_reason": "stop",
                "message": {
                    "content": [
                        { "type": "text", "text": "Line 1" },
                        { "type": "text", "text": "Line 2" }
                    ]
                }
            }],
            "usage": { "prompt_tokens": 5, "completion_tokens": 7, "total_tokens": 12 }
        })
        .to_string();

        let parsed = parse_openai_chat_response(&ok_json, "fallback", None).unwrap();
        assert_eq!(parsed.content, "Line 1\nLine 2");
        assert_eq!(parsed.model, "gpt-4.1-mini");
        assert_eq!(parsed.usage.unwrap().total_tokens, Some(12));

        let err_401 = map_http_error(
            401,
            r#"{"error":{"message":"Incorrect API key dummy-test-token-1234567890"}}"#,
            "dummy-test-token-1234567890",
        );
        assert_eq!(err_401.code, "AUTH_ERROR");
        assert_eq!(err_401.status_code, Some(401));
        assert!(!err_401.message.contains("dummy-test-token-1234567890"));
        assert!(err_401.message.contains("HTTP 401"));

        let err_403 = map_http_error(
            403,
            r#"{"detail":"Forbidden for key gsk_testforbidden00001111"}"#,
            "gsk_testforbidden00001111",
        );
        assert_eq!(err_403.code, "AUTH_ERROR");
        assert_eq!(err_403.status_code, Some(403));
        assert!(!err_403.message.contains("gsk_testforbidden00001111"));
        assert!(err_403.message.contains("HTTP 403"));

        let err_429 = map_http_error(429, r#"{"message":"Rate limit"}"#, "dummy-x");
        assert_eq!(err_429.code, "RATE_LIMITED");

        assert_eq!(
            parse_openai_chat_response("not-json", "m", None)
                .unwrap_err()
                .code,
            "INVALID_RESPONSE"
        );
        assert_eq!(
            parse_openai_chat_response(r#"{"choices":[]}"#, "m", None)
                .unwrap_err()
                .code,
            "INVALID_RESPONSE"
        );

        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let cfg_dir = std::env::temp_dir().join(format!("torqcode_ai_cfg_test_{nanos}"));
        let cfg_path = cfg_dir.join("ai-config.json");
        let saved = save_ai_config_to_path(
            &cfg_path,
            &AiProviderConfig {
                provider_id: "openai-compatible".to_string(),
                display_name: "Groq".to_string(),
                base_url: "https://api.groq.com/openai/v1/".to_string(),
                model: "llama-3.3-70b-versatile".to_string(),
                system_prompt: "Be helpful".to_string(),
                temperature: Some(0.3),
            },
        )
        .unwrap();
        let loaded = load_ai_config_from_path(&cfg_path).unwrap();
        assert_eq!(saved, loaded);

        // Legacy ai-config.json missing displayName loads cleanly.
        let legacy_json = r#"{"providerId":"openai-compatible","baseUrl":"https://api.openai.com/v1","model":"gpt-4o-mini"}"#;
        fs::write(&cfg_path, legacy_json).unwrap();
        let migrated = load_ai_config_from_path(&cfg_path).unwrap();
        assert_eq!(migrated.provider_id, "openai-compatible");
        assert_eq!(migrated.display_name, "OpenAI-Compatible");

        // Preserves existing stored openai-compatible credential when no ai-config.json exists yet.
        let store = MemorySecretStore::default();
        let logger = DiagnosticLogger::new();
        store
            .set_secret("openai-compatible", "dummy-legacy-compat-key-1234")
            .unwrap();
        let missing_cfg_path = cfg_dir.join("nonexistent.json");
        let legacy_bundle = load_config_bundle_from_path(Some(&missing_cfg_path), &store, &logger);
        assert_eq!(legacy_bundle.config.provider_id, "openai-compatible");
        assert!(legacy_bundle.credential.configured);

        let _ = fs::remove_dir_all(&cfg_dir);
    }

    #[tokio::test]
    async fn sends_chat_with_bearer_key_and_parses_response_and_usage() {
        let store = MemorySecretStore::default();
        let logger = DiagnosticLogger::new();
        let openai_secret = "dummy-openai-test-key-1111";
        let compat_secret = "dummy-compat-test-key-5555";
        store.set_secret("openai", openai_secret).unwrap();
        store.set_secret("openai-compatible", compat_secret).unwrap();

        let body = serde_json::json!({
            "model": "gpt-4o-mini",
            "choices": [{
                "finish_reason": "stop",
                "message": { "role": "assistant", "content": "Hello from mock transport!" }
            }],
            "usage": { "prompt_tokens": 12, "completion_tokens": 6, "total_tokens": 18 }
        })
        .to_string();

        let (transport, captured) = MockHttpTransport::ok(200, body.clone());

        let openai_res = send_chat_with_store_and_transport(
            &test_http_client(),
            &transport,
            &store,
            &logger,
            AiChatRequest {
                request_id: "req-openai".to_string(),
                config: AiProviderConfig::default(),
                messages: vec![AiChatMessageInput {
                    role: "user".to_string(),
                    content: "Hello OpenAI".to_string(),
                }],
            },
            None,
        )
        .await
        .unwrap();
        assert_eq!(openai_res.content, "Hello from mock transport!");

        let (compat_transport, compat_captured) = MockHttpTransport::ok(200, body);
        let compat_res = send_chat_with_store_and_transport(
            &test_http_client(),
            &compat_transport,
            &store,
            &logger,
            AiChatRequest {
                request_id: "req-compat".to_string(),
                config: AiProviderConfig {
                    provider_id: "openai-compatible".to_string(),
                    display_name: "DeepSeek".to_string(),
                    base_url: "https://api.deepseek.com".to_string(),
                    model: "deepseek-chat".to_string(),
                    system_prompt: "Helpful coding assistant".to_string(),
                    temperature: Some(0.1),
                },
                messages: vec![AiChatMessageInput {
                    role: "user".to_string(),
                    content: "Hi!".to_string(),
                }],
            },
            None,
        )
        .await
        .unwrap();

        assert_eq!(compat_res.content, "Hello from mock transport!");
        assert_eq!(compat_res.usage.unwrap().total_tokens, Some(18));

        let openai_sent = captured.lock().unwrap();
        assert_eq!(openai_sent[0].url, "https://api.openai.com/v1/chat/completions");
        assert_eq!(
            openai_sent[0].auth_header.as_deref(),
            Some("Bearer dummy-openai-test-key-1111")
        );

        let sent = compat_captured.lock().unwrap();
        assert_eq!(sent.len(), 1);
        assert_eq!(sent[0].method, "POST");
        assert_eq!(sent[0].url, "https://api.deepseek.com/chat/completions");
        assert_eq!(
            sent[0].auth_header.as_deref(),
            Some("Bearer dummy-compat-test-key-5555")
        );
        assert!(sent[0].body_text.contains("deepseek-chat"));
        assert!(sent[0].body_text.contains("Helpful coding assistant"));
        assert!(sent[0].body_text.contains("Hi!"));
    }

    #[tokio::test]
    async fn redacts_secrets_on_provider_and_network_errors_and_rejects_invalid_json() {
        let store = MemorySecretStore::default();
        let logger = DiagnosticLogger::new();
        let secret = "dummy-echoed-test-key-99999999";
        store.set_secret("openai", secret).unwrap();

        let err_body = serde_json::json!({
            "error": { "message": format!("Invalid key {secret}") }
        })
        .to_string();
        let (auth_transport, _) = MockHttpTransport::ok(401, err_body);

        let err = send_chat_with_store_and_transport(
            &test_http_client(),
            &auth_transport,
            &store,
            &logger,
            AiChatRequest {
                request_id: "req-2".to_string(),
                config: AiProviderConfig::default(),
                messages: vec![AiChatMessageInput {
                    role: "user".to_string(),
                    content: "Hi".to_string(),
                }],
            },
            None,
        )
        .await
        .unwrap_err();

        assert_eq!(err.code, "AUTH_ERROR");
        assert_eq!(err.status_code, Some(401));
        assert!(!err.message.contains(secret));

        let (forbidden_transport, _) = MockHttpTransport::ok(
            403,
            serde_json::json!({
                "message": format!("Model access denied for Bearer {secret}")
            })
            .to_string(),
        );
        let forbidden_err = send_chat_with_store_and_transport(
            &test_http_client(),
            &forbidden_transport,
            &store,
            &logger,
            AiChatRequest {
                request_id: "req-403".to_string(),
                config: AiProviderConfig::default(),
                messages: vec![AiChatMessageInput {
                    role: "user".to_string(),
                    content: "Hi".to_string(),
                }],
            },
            None,
        )
        .await
        .unwrap_err();
        assert_eq!(forbidden_err.code, "AUTH_ERROR");
        assert_eq!(forbidden_err.status_code, Some(403));
        assert!(!forbidden_err.message.contains(secret));

        let (net_transport, _) =
            MockHttpTransport::err(HttpTransportError::Connect(format!("refused {secret}")), 0);
        let net_err = send_chat_with_store_and_transport(
            &test_http_client(),
            &net_transport,
            &store,
            &logger,
            AiChatRequest {
                request_id: "req-net".to_string(),
                config: AiProviderConfig::default(),
                messages: vec![AiChatMessageInput {
                    role: "user".to_string(),
                    content: "Hi".to_string(),
                }],
            },
            None,
        )
        .await
        .unwrap_err();
        assert_eq!(net_err.code, "NETWORK_ERROR");
        assert!(!net_err.message.contains(secret));

        let (bad_transport, _) = MockHttpTransport::ok(200, "not valid json".to_string());
        let bad_err = send_chat_with_store_and_transport(
            &test_http_client(),
            &bad_transport,
            &store,
            &logger,
            AiChatRequest {
                request_id: "req-3".to_string(),
                config: AiProviderConfig::default(),
                messages: vec![AiChatMessageInput {
                    role: "user".to_string(),
                    content: "Hi".to_string(),
                }],
            },
            None,
        )
        .await
        .unwrap_err();
        assert_eq!(bad_err.code, "INVALID_RESPONSE");
    }

    #[tokio::test]
    async fn fails_validation_when_api_key_missing_and_handles_cancellation() {
        let store = MemorySecretStore::default();
        let logger = DiagnosticLogger::new();
        let (unused_transport, _) = MockHttpTransport::ok(200, "{}".to_string());

        // Storing a key under openai must not satisfy openai-compatible.
        store.set_secret("openai", "dummy-openai-only-123456").unwrap();

        let missing_err = send_chat_with_store_and_transport(
            &test_http_client(),
            &unused_transport,
            &store,
            &logger,
            AiChatRequest {
                request_id: "req-missing".to_string(),
                config: AiProviderConfig {
                    provider_id: "openai-compatible".to_string(),
                    display_name: "Custom Gateway".to_string(),
                    base_url: "https://example.invalid/v1".to_string(),
                    model: "model-1".to_string(),
                    system_prompt: String::new(),
                    temperature: None,
                },
                messages: vec![AiChatMessageInput {
                    role: "user".to_string(),
                    content: "Hi".to_string(),
                }],
            },
            None,
        )
        .await
        .unwrap_err();
        assert_eq!(missing_err.code, "CONFIGURATION_INVALID");
        assert!(missing_err.message.contains("Custom Gateway"));

        let (slow_transport, _) =
            MockHttpTransport::err(HttpTransportError::Timeout, 2000);

        let (tx, rx) = oneshot::channel();
        let _ = tx.send(());

        let cancelled_err = send_chat_with_store_and_transport(
            &test_http_client(),
            &slow_transport,
            &store,
            &logger,
            AiChatRequest {
                request_id: "req-cancel".to_string(),
                config: AiProviderConfig::default(),
                messages: vec![AiChatMessageInput {
                    role: "user".to_string(),
                    content: "Wait".to_string(),
                }],
            },
            Some(rx),
        )
        .await
        .unwrap_err();
        assert_eq!(cancelled_err.code, "CANCELLED");
    }
}
