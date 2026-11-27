use crate::fs_commands::to_display_path;
use crate::logger::DiagnosticLogger;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager, State};

pub const CURRENT_SCHEMA_VERSION: u32 = 1;
pub const DEFAULT_SIDEBAR_WIDTH: u32 = 260;
pub const MIN_SIDEBAR_WIDTH: u32 = 180;
pub const MAX_SIDEBAR_WIDTH: u32 = 520;

fn default_schema_version() -> u32 {
    CURRENT_SCHEMA_VERSION
}

fn default_sidebar_width() -> u32 {
    DEFAULT_SIDEBAR_WIDTH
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
    #[serde(default = "default_sidebar_width")]
    pub sidebar_width: u32,
}

impl Default for WorkspaceState {
    fn default() -> Self {
        Self {
            schema_version: CURRENT_SCHEMA_VERSION,
            workspace_root: None,
            open_files: Vec::new(),
            active_file: None,
            sidebar_width: DEFAULT_SIDEBAR_WIDTH,
        }
    }
}

/// Remove missing directories/files and out-of-workspace paths so startup never crashes.
pub fn sanitize_workspace_state(raw: WorkspaceState) -> WorkspaceState {
    let sidebar_width = if raw.sidebar_width == 0 {
        DEFAULT_SIDEBAR_WIDTH
    } else {
        raw.sidebar_width.clamp(MIN_SIDEBAR_WIDTH, MAX_SIDEBAR_WIDTH)
    };

    let Some(raw_root) = raw.workspace_root else {
        return WorkspaceState {
            schema_version: CURRENT_SCHEMA_VERSION,
            workspace_root: None,
            open_files: Vec::new(),
            active_file: None,
            sidebar_width,
        };
    };

    let Ok(canonical_root) = fs::canonicalize(&raw_root) else {
        return WorkspaceState {
            schema_version: CURRENT_SCHEMA_VERSION,
            workspace_root: None,
            open_files: Vec::new(),
            active_file: None,
            sidebar_width,
        };
    };

    if !canonical_root.is_dir() {
        return WorkspaceState {
            schema_version: CURRENT_SCHEMA_VERSION,
            workspace_root: None,
            open_files: Vec::new(),
            active_file: None,
            sidebar_width,
        };
    }

    let mut seen = HashSet::new();
    let mut sanitized_files = Vec::new();

    for file_path in raw.open_files {
        let Ok(canonical_file) = fs::canonicalize(&file_path) else {
            continue;
        };
        if !canonical_file.is_file() || !canonical_file.starts_with(&canonical_root) {
            continue;
        }
        let display = to_display_path(&canonical_file);
        if seen.insert(display.clone()) {
            sanitized_files.push(display);
        }
    }

    let active_file = raw
        .active_file
        .and_then(|p| fs::canonicalize(p).ok())
        .filter(|p| p.is_file() && p.starts_with(&canonical_root))
        .map(|p| to_display_path(&p))
        .filter(|display| sanitized_files.contains(display))
        .or_else(|| sanitized_files.first().cloned());

    WorkspaceState {
        schema_version: CURRENT_SCHEMA_VERSION,
        workspace_root: Some(to_display_path(&canonical_root)),
        open_files: sanitized_files,
        active_file,
        sidebar_width,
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
    fn load_state_recovers_from_missing_or_invalid_json() {
        let dir = make_temp_dir("json");
        let state_path = dir.join("workspace-state.json");

        assert_eq!(load_state_from_file(&state_path).unwrap(), WorkspaceState::default());

        fs::write(&state_path, "{broken json").unwrap();
        assert!(load_state_from_file(&state_path).is_err());

        let _ = fs::remove_dir_all(&dir);
    }
}
