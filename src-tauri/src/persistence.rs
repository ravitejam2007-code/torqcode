use crate::fs_commands::to_display_path;
use crate::logger::DiagnosticLogger;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager, State};

pub const CURRENT_SCHEMA_VERSION: u32 = 2;
pub const DEFAULT_SIDEBAR_WIDTH: u32 = 260;
pub const MIN_SIDEBAR_WIDTH: u32 = 180;
pub const MAX_SIDEBAR_WIDTH: u32 = 520;
pub const DEFAULT_EDITOR_SPLIT_RATIO: u32 = 50;
pub const MIN_EDITOR_SPLIT_RATIO: u32 = 20;
pub const MAX_EDITOR_SPLIT_RATIO: u32 = 80;
pub const DEFAULT_TERMINAL_HEIGHT: u32 = 220;
pub const MIN_TERMINAL_HEIGHT: u32 = 120;
pub const MAX_TERMINAL_HEIGHT: u32 = 500;
pub const MAX_RECENT_PROJECTS: usize = 10;

fn default_schema_version() -> u32 {
    CURRENT_SCHEMA_VERSION
}

fn default_sidebar_width() -> u32 {
    DEFAULT_SIDEBAR_WIDTH
}

fn default_editor_split_ratio() -> u32 {
    DEFAULT_EDITOR_SPLIT_RATIO
}

fn default_terminal_height() -> u32 {
    DEFAULT_TERMINAL_HEIGHT
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceState {
    #[serde(default = "default_schema_version")]
    pub schema_version: u32,
    pub workspace_root: Option<String>,
    #[serde(default)]
    pub open_files: Vec<String>,
    pub active_file: Option<String>,
    #[serde(default)]
    pub secondary_open_files: Vec<String>,
    #[serde(default)]
    pub secondary_active_file: Option<String>,
    #[serde(default)]
    pub split_open: bool,
    #[serde(default)]
    pub active_group: u8,
    #[serde(default = "default_editor_split_ratio")]
    pub editor_split_ratio: u32,
    #[serde(default)]
    pub terminal_open: bool,
    #[serde(default = "default_terminal_height")]
    pub terminal_height: u32,
    #[serde(default = "default_sidebar_width")]
    pub sidebar_width: u32,
    #[serde(default)]
    pub recent_projects: Vec<String>,
}

impl Default for WorkspaceState {
    fn default() -> Self {
        Self {
            schema_version: CURRENT_SCHEMA_VERSION,
            workspace_root: None,
            open_files: Vec::new(),
            active_file: None,
            secondary_open_files: Vec::new(),
            secondary_active_file: None,
            split_open: false,
            active_group: 0,
            editor_split_ratio: DEFAULT_EDITOR_SPLIT_RATIO,
            terminal_open: false,
            terminal_height: DEFAULT_TERMINAL_HEIGHT,
            sidebar_width: DEFAULT_SIDEBAR_WIDTH,
            recent_projects: Vec::new(),
        }
    }
}

fn sanitize_recent_projects(raw_projects: Vec<String>) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut cleaned = Vec::new();
    for raw in raw_projects {
        let Ok(canonical) = fs::canonicalize(&raw) else {
            continue;
        };
        if !canonical.is_dir() {
            continue;
        }
        let display = to_display_path(&canonical);
        if seen.insert(display.clone()) {
            cleaned.push(display);
            if cleaned.len() >= MAX_RECENT_PROJECTS {
                break;
            }
        }
    }
    cleaned
}

fn sanitize_group_files(
    raw_files: Vec<String>,
    raw_active: Option<String>,
    canonical_root: &Path,
) -> (Vec<String>, Option<String>) {
    let mut seen = HashSet::new();
    let mut sanitized_files = Vec::new();

    for file_path in raw_files {
        let Ok(canonical_file) = fs::canonicalize(&file_path) else {
            continue;
        };
        if !canonical_file.is_file() || !canonical_file.starts_with(canonical_root) {
            continue;
        }
        let display = to_display_path(&canonical_file);
        if seen.insert(display.clone()) {
            sanitized_files.push(display);
        }
    }

    let active_file = raw_active
        .and_then(|p| fs::canonicalize(p).ok())
        .filter(|p| p.is_file() && p.starts_with(canonical_root))
        .map(|p| to_display_path(&p))
        .filter(|display| sanitized_files.contains(display))
        .or_else(|| sanitized_files.first().cloned());

    (sanitized_files, active_file)
}

/// Remove missing directories/files and out-of-workspace paths so startup never crashes.
pub fn sanitize_workspace_state(raw: WorkspaceState) -> WorkspaceState {
    let sidebar_width = if raw.sidebar_width == 0 {
        DEFAULT_SIDEBAR_WIDTH
    } else {
        raw.sidebar_width.clamp(MIN_SIDEBAR_WIDTH, MAX_SIDEBAR_WIDTH)
    };
    let editor_split_ratio = if raw.editor_split_ratio == 0 {
        DEFAULT_EDITOR_SPLIT_RATIO
    } else {
        raw.editor_split_ratio
            .clamp(MIN_EDITOR_SPLIT_RATIO, MAX_EDITOR_SPLIT_RATIO)
    };
    let terminal_height = if raw.terminal_height == 0 {
        DEFAULT_TERMINAL_HEIGHT
    } else {
        raw.terminal_height
            .clamp(MIN_TERMINAL_HEIGHT, MAX_TERMINAL_HEIGHT)
    };
    let recent_projects = sanitize_recent_projects(raw.recent_projects);

    let root_dir = raw
        .workspace_root
        .as_deref()
        .and_then(|r| fs::canonicalize(r).ok())
        .filter(|p| p.is_dir());

    let Some(canonical_root) = root_dir else {
        return WorkspaceState {
            schema_version: CURRENT_SCHEMA_VERSION,
            workspace_root: None,
            open_files: Vec::new(),
            active_file: None,
            secondary_open_files: Vec::new(),
            secondary_active_file: None,
            split_open: false,
            active_group: 0,
            editor_split_ratio,
            terminal_open: raw.terminal_open,
            terminal_height,
            sidebar_width,
            recent_projects,
        };
    };

    let (open_files, active_file) =
        sanitize_group_files(raw.open_files, raw.active_file, &canonical_root);
    let (secondary_open_files, secondary_active_file) = sanitize_group_files(
        raw.secondary_open_files,
        raw.secondary_active_file,
        &canonical_root,
    );

    let split_open = raw.split_open || !secondary_open_files.is_empty();
    let active_group = if split_open && raw.active_group == 1 {
        1
    } else {
        0
    };

    WorkspaceState {
        schema_version: CURRENT_SCHEMA_VERSION,
        workspace_root: Some(to_display_path(&canonical_root)),
        open_files,
        active_file,
        secondary_open_files,
        secondary_active_file,
        split_open,
        active_group,
        editor_split_ratio,
        terminal_open: raw.terminal_open,
        terminal_height,
        sidebar_width,
        recent_projects,
    }
}

pub fn load_state_from_file(path: &Path) -> Result<WorkspaceState, String> {
    if !path.exists() {
        return Ok(WorkspaceState::default());
    }
    let raw = fs::read_to_string(path).map_err(|e| format!("Failed reading state file: {e}"))?;
    let parsed: WorkspaceState =
        serde_json::from_str(&raw).map_err(|e| format!("Failed parsing state JSON: {e}"))?;
    Ok(sanitize_workspace_state(parsed))
}

pub fn save_state_to_file(path: &Path, state: &WorkspaceState) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed creating app data directory: {e}"))?;
    }
    let sanitized = sanitize_workspace_state(state.clone());
    let json = serde_json::to_string_pretty(&sanitized)
        .map_err(|e| format!("Failed serializing workspace state: {e}"))?;

    let tmp_path = path.with_extension("json.tmp");
    fs::write(&tmp_path, json.as_bytes())
        .map_err(|e| format!("Failed writing temporary state file: {e}"))?;

    if let Err(rename_err) = fs::rename(&tmp_path, path) {
        let _ = fs::remove_file(&tmp_path);
        fs::write(path, json.as_bytes()).map_err(|e| {
            format!("Failed persisting state (rename: {rename_err}, direct write: {e})")
        })?;
    }

    Ok(())
}

fn state_file_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Could not resolve app data directory: {e}"))?;
    Ok(dir.join("workspace-state.json"))
}

#[tauri::command]
pub fn load_workspace_state(app: AppHandle, logger: State<'_, DiagnosticLogger>) -> WorkspaceState {
    let path = match state_file_path(&app) {
        Ok(p) => p,
        Err(e) => {
            logger.log("WARN", &e);
            return WorkspaceState::default();
        }
    };

    match load_state_from_file(&path) {
        Ok(state) => {
            logger.log("INFO", "Loaded workspace state");
            state
        }
        Err(e) => {
            let backup_path = path.with_extension("corrupt.json");
            let _ = fs::copy(&path, &backup_path);
            logger.log("WARN", &format!("Resetting invalid workspace state: {e}"));
            WorkspaceState::default()
        }
    }
}

#[tauri::command]
pub fn save_workspace_state(
    app: AppHandle,
    state: WorkspaceState,
    logger: State<'_, DiagnosticLogger>,
) -> Result<(), String> {
    let path = state_file_path(&app)?;
    if let Err(e) = save_state_to_file(&path, &state) {
        logger.log("ERROR", &e);
        return Err(e);
    }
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
        let dir = std::env::temp_dir().join(format!("torqcode_state_test_{name}_{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn sanitize_filters_deleted_and_outside_files_and_clamps_width() {
        let root_dir = make_temp_dir("valid");
        let existing_file = root_dir.join("main.rs");
        fs::write(&existing_file, "fn main() {}").unwrap();

        let outside_dir = make_temp_dir("outside");
        let outside_file = outside_dir.join("other.txt");
        fs::write(&outside_file, "outside").unwrap();

        let missing_file = root_dir.join("deleted.ts");

        let raw = WorkspaceState {
            schema_version: 1,
            workspace_root: Some(root_dir.to_string_lossy().into_owned()),
            open_files: vec![
                existing_file.to_string_lossy().into_owned(),
                existing_file.to_string_lossy().into_owned(),
                missing_file.to_string_lossy().into_owned(),
                outside_file.to_string_lossy().into_owned(),
            ],
            active_file: Some(missing_file.to_string_lossy().into_owned()),
            sidebar_width: 90,
            ..Default::default()
        };

        let cleaned = sanitize_workspace_state(raw);
        let expected_file = to_display_path(&fs::canonicalize(&existing_file).unwrap());
        assert_eq!(cleaned.sidebar_width, MIN_SIDEBAR_WIDTH);
        assert_eq!(cleaned.open_files, vec![expected_file.clone()]);
        assert_eq!(cleaned.active_file, Some(expected_file));

        let _ = fs::remove_dir_all(&root_dir);
        let _ = fs::remove_dir_all(&outside_dir);
    }

    #[test]
    fn migrates_v1_json_and_sanitizes_split_and_recent_projects() {
        let dir = make_temp_dir("migrate");
        let file_a = dir.join("a.ts");
        let file_b = dir.join("b.ts");
        fs::write(&file_a, "a").unwrap();
        fs::write(&file_b, "b").unwrap();

        let state_path = dir.join("workspace-state.json");
        let v1_json = serde_json::json!({
            "schemaVersion": 1,
            "workspaceRoot": dir.to_string_lossy(),
            "openFiles": [file_a.to_string_lossy()],
            "activeFile": file_a.to_string_lossy(),
            "sidebarWidth": 300
        });
        fs::write(&state_path, v1_json.to_string()).unwrap();

        let migrated = load_state_from_file(&state_path).unwrap();
        assert_eq!(migrated.schema_version, CURRENT_SCHEMA_VERSION);
        assert_eq!(migrated.editor_split_ratio, DEFAULT_EDITOR_SPLIT_RATIO);
        assert_eq!(migrated.terminal_height, DEFAULT_TERMINAL_HEIGHT);
        assert!(!migrated.split_open);

        let split_state = WorkspaceState {
            workspace_root: Some(dir.to_string_lossy().into_owned()),
            open_files: vec![file_a.to_string_lossy().into_owned()],
            active_file: Some(file_a.to_string_lossy().into_owned()),
            secondary_open_files: vec![file_b.to_string_lossy().into_owned()],
            secondary_active_file: Some(file_b.to_string_lossy().into_owned()),
            split_open: true,
            active_group: 1,
            editor_split_ratio: 95,
            terminal_open: true,
            terminal_height: 40,
            recent_projects: vec![
                dir.to_string_lossy().into_owned(),
                dir.to_string_lossy().into_owned(),
                dir.join("missing_folder").to_string_lossy().into_owned(),
            ],
            ..Default::default()
        };
        let sanitized = sanitize_workspace_state(split_state);
        assert_eq!(sanitized.editor_split_ratio, MAX_EDITOR_SPLIT_RATIO);
        assert_eq!(sanitized.terminal_height, MIN_TERMINAL_HEIGHT);
        assert_eq!(sanitized.active_group, 1);
        assert_eq!(sanitized.recent_projects.len(), 1);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn load_state_recovers_from_missing_or_invalid_json() {
        let dir = make_temp_dir("json");
        let state_path = dir.join("workspace-state.json");

        assert_eq!(
            load_state_from_file(&state_path).unwrap(),
            WorkspaceState::default()
        );

        fs::write(&state_path, "{broken json").unwrap();
        assert!(load_state_from_file(&state_path).is_err());

        let _ = fs::remove_dir_all(&dir);
    }
}
