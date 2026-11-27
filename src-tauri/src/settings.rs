use crate::fs_commands::WorkspaceSessionState;
use crate::logger::DiagnosticLogger;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager, State};

pub const MIN_FONT_SIZE: u32 = 10;
pub const MAX_FONT_SIZE: u32 = 28;
pub const DEFAULT_FONT_SIZE: u32 = 14;
pub const MIN_TAB_SIZE: u32 = 1;
pub const MAX_TAB_SIZE: u32 = 8;
pub const DEFAULT_TAB_SIZE: u32 = 2;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct EditorSettings {
    #[serde(default = "default_font_size")]
    pub font_size: u32,
    #[serde(default = "default_tab_size")]
    pub tab_size: u32,
    #[serde(default = "default_word_wrap")]
    pub word_wrap: String,
    #[serde(default = "default_theme")]
    pub theme: String,
    #[serde(default)]
    pub terminal_shell: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PartialEditorSettings {
    pub font_size: Option<u32>,
    pub tab_size: Option<u32>,
    pub word_wrap: Option<String>,
    pub theme: Option<String>,
    pub terminal_shell: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SettingsBundle {
    pub global: EditorSettings,
    pub project: Option<PartialEditorSettings>,
    pub effective: EditorSettings,
    pub has_workspace: bool,
}

fn default_font_size() -> u32 {
    DEFAULT_FONT_SIZE
}

fn default_tab_size() -> u32 {
    DEFAULT_TAB_SIZE
}

fn default_word_wrap() -> String {
    "off".to_string()
}

fn default_theme() -> String {
    "dark".to_string()
}

impl Default for EditorSettings {
    fn default() -> Self {
        Self {
            font_size: DEFAULT_FONT_SIZE,
            tab_size: DEFAULT_TAB_SIZE,
            word_wrap: default_word_wrap(),
            theme: default_theme(),
            terminal_shell: String::new(),
        }
    }
}

fn normalize_word_wrap(raw: &str) -> String {
    if raw.eq_ignore_ascii_case("on") {
        "on".to_string()
    } else {
        "off".to_string()
    }
}

fn normalize_theme(raw: &str) -> String {
    if raw.eq_ignore_ascii_case("light") {
        "light".to_string()
    } else {
        "dark".to_string()
    }
}

pub fn sanitize_settings(raw: EditorSettings) -> EditorSettings {
    let font_size = if raw.font_size == 0 {
        DEFAULT_FONT_SIZE
    } else {
        raw.font_size.clamp(MIN_FONT_SIZE, MAX_FONT_SIZE)
    };
    let tab_size = if raw.tab_size == 0 {
        DEFAULT_TAB_SIZE
    } else {
        raw.tab_size.clamp(MIN_TAB_SIZE, MAX_TAB_SIZE)
    };

    EditorSettings {
        font_size,
        tab_size,
        word_wrap: normalize_word_wrap(&raw.word_wrap),
        theme: normalize_theme(&raw.theme),
        terminal_shell: raw.terminal_shell.trim().to_string(),
    }
}

pub fn sanitize_partial_settings(raw: PartialEditorSettings) -> PartialEditorSettings {
    PartialEditorSettings {
        font_size: raw.font_size.map(|v| v.clamp(MIN_FONT_SIZE, MAX_FONT_SIZE)),
        tab_size: raw.tab_size.map(|v| v.clamp(MIN_TAB_SIZE, MAX_TAB_SIZE)),
        word_wrap: raw.word_wrap.as_deref().map(normalize_word_wrap),
        theme: raw.theme.as_deref().map(normalize_theme),
        terminal_shell: raw
            .terminal_shell
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty()),
    }
}

pub fn merge_settings(
    global: &EditorSettings,
    project: Option<&PartialEditorSettings>,
) -> EditorSettings {
    let clean_global = sanitize_settings(global.clone());
    let Some(proj) = project else {
        return clean_global;
    };
    let clean_proj = sanitize_partial_settings(proj.clone());

    sanitize_settings(EditorSettings {
        font_size: clean_proj.font_size.unwrap_or(clean_global.font_size),
        tab_size: clean_proj.tab_size.unwrap_or(clean_global.tab_size),
        word_wrap: clean_proj.word_wrap.unwrap_or(clean_global.word_wrap),
        theme: clean_proj.theme.unwrap_or(clean_global.theme),
        terminal_shell: clean_proj
            .terminal_shell
            .unwrap_or(clean_global.terminal_shell),
    })
}

pub fn load_global_settings_from_path(path: &Path) -> Result<EditorSettings, String> {
    if !path.exists() {
        return Ok(EditorSettings::default());
    }
    let raw = fs::read_to_string(path).map_err(|e| format!("Failed reading settings: {e}"))?;
    let parsed: EditorSettings =
        serde_json::from_str(&raw).map_err(|e| format!("Invalid settings JSON: {e}"))?;
    Ok(sanitize_settings(parsed))
}

pub fn save_global_settings_to_path(
    path: &Path,
    settings: &EditorSettings,
) -> Result<EditorSettings, String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed creating settings directory: {e}"))?;
    }
    let clean = sanitize_settings(settings.clone());
    let json = serde_json::to_string_pretty(&clean)
        .map_err(|e| format!("Failed serializing settings: {e}"))?;
    write_json_atomic(path, &json)?;
    Ok(clean)
}

pub fn load_project_settings_from_root(root: &Path) -> Result<Option<PartialEditorSettings>, String> {
    let path = root.join(".torqcode").join("settings.json");
    if !path.exists() {
        return Ok(None);
    }
    let raw =
        fs::read_to_string(&path).map_err(|e| format!("Failed reading project settings: {e}"))?;
    let parsed: PartialEditorSettings =
        serde_json::from_str(&raw).map_err(|e| format!("Invalid project settings JSON: {e}"))?;
    Ok(Some(sanitize_partial_settings(parsed)))
}

pub fn save_project_settings_to_root(
    root: &Path,
    partial: &PartialEditorSettings,
) -> Result<PartialEditorSettings, String> {
    let clean = sanitize_partial_settings(partial.clone());
    let dir = root.join(".torqcode");
    fs::create_dir_all(&dir)
        .map_err(|e| format!("Failed creating .torqcode directory: {e}"))?;
    let path = dir.join("settings.json");
    let json = serde_json::to_string_pretty(&clean)
        .map_err(|e| format!("Failed serializing project settings: {e}"))?;
    write_json_atomic(&path, &json)?;
    Ok(clean)
}

fn write_json_atomic(path: &Path, json: &str) -> Result<(), String> {
    let tmp_path = path.with_extension("json.tmp");
    fs::write(&tmp_path, json.as_bytes())
        .map_err(|e| format!("Failed writing temporary settings file: {e}"))?;
    if let Err(rename_err) = fs::rename(&tmp_path, path) {
        let _ = fs::remove_file(&tmp_path);
        fs::write(path, json.as_bytes())
            .map_err(|e| format!("Failed saving settings ({rename_err}; {e})"))?;
    }
    Ok(())
}

fn global_settings_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Could not resolve app data directory: {e}"))?;
    Ok(dir.join("settings.json"))
}

pub fn load_effective_settings(app: &AppHandle, workspace_root: Option<&Path>) -> SettingsBundle {
    let global = global_settings_path(app)
        .ok()
        .and_then(|p| load_global_settings_from_path(&p).ok())
        .unwrap_or_default();

    let project = workspace_root.and_then(|root| load_project_settings_from_root(root).ok().flatten());
    let effective = merge_settings(&global, project.as_ref());

    SettingsBundle {
        global,
        project,
        effective,
        has_workspace: workspace_root.is_some(),
    }
}

#[tauri::command]
pub fn load_settings(
    app: AppHandle,
    session: State<'_, WorkspaceSessionState>,
) -> SettingsBundle {
    let root = session.0.lock().ok().and_then(|g| g.clone());
    load_effective_settings(&app, root.as_deref())
}

#[tauri::command]
pub fn save_global_settings(
    app: AppHandle,
    settings: EditorSettings,
    session: State<'_, WorkspaceSessionState>,
    logger: State<'_, DiagnosticLogger>,
) -> Result<SettingsBundle, String> {
    let path = global_settings_path(&app)?;
    if let Err(e) = save_global_settings_to_path(&path, &settings) {
        logger.log("ERROR", &e);
        return Err(e);
    }
    logger.log("INFO", "Saved global settings");
    let root = session.0.lock().ok().and_then(|g| g.clone());
    Ok(load_effective_settings(&app, root.as_deref()))
}

#[tauri::command]
pub fn save_project_settings(
    app: AppHandle,
    project: PartialEditorSettings,
    session: State<'_, WorkspaceSessionState>,
    logger: State<'_, DiagnosticLogger>,
) -> Result<SettingsBundle, String> {
    let root = session
        .0
        .lock()
        .map_err(|_| "Workspace session lock poisoned.".to_string())?
        .clone()
        .ok_or_else(|| "Open a project folder before saving project settings.".to_string())?;

    if let Err(e) = save_project_settings_to_root(&root, &project) {
        logger.log("ERROR", &e);
        return Err(e);
    }
    logger.log("INFO", "Saved project settings");
    Ok(load_effective_settings(&app, Some(&root)))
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
        let dir = std::env::temp_dir().join(format!("torqcode_settings_test_{name}_{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn merges_project_overrides_over_global_and_clamps_bounds() {
        let global = sanitize_settings(EditorSettings {
            font_size: 40,
            tab_size: 0,
            word_wrap: "off".to_string(),
            theme: "dark".to_string(),
            terminal_shell: "powershell.exe".to_string(),
        });
        assert_eq!(global.font_size, MAX_FONT_SIZE);
        assert_eq!(global.tab_size, DEFAULT_TAB_SIZE);

        let project = PartialEditorSettings {
            font_size: None,
            tab_size: Some(4),
            word_wrap: Some("on".to_string()),
            theme: Some("light".to_string()),
            terminal_shell: Some("  ".to_string()),
        };

        let merged = merge_settings(&global, Some(&project));
        assert_eq!(merged.font_size, MAX_FONT_SIZE);
        assert_eq!(merged.tab_size, 4);
        assert_eq!(merged.word_wrap, "on");
        assert_eq!(merged.theme, "light");
        assert_eq!(merged.terminal_shell, "powershell.exe");
    }

    #[test]
    fn persists_and_loads_global_and_project_settings() {
        let dir = make_temp_dir("persist");
        let global_path = dir.join("settings.json");

        let saved_global = save_global_settings_to_path(
            &global_path,
            &EditorSettings {
                font_size: 16,
                tab_size: 4,
                word_wrap: "on".to_string(),
                theme: "light".to_string(),
                terminal_shell: "cmd.exe".to_string(),
            },
        )
        .unwrap();

        let loaded_global = load_global_settings_from_path(&global_path).unwrap();
        assert_eq!(saved_global, loaded_global);

        save_project_settings_to_root(
            &dir,
            &PartialEditorSettings {
                theme: Some("dark".to_string()),
                ..Default::default()
            },
        )
        .unwrap();
        let loaded_project = load_project_settings_from_root(&dir).unwrap().unwrap();
        assert_eq!(loaded_project.theme.as_deref(), Some("dark"));

        let _ = fs::remove_dir_all(&dir);
    }
}
