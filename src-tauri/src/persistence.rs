use crate::fs_commands::to_display_path;
use crate::logger::DiagnosticLogger;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager, State};

pub const CURRENT_SCHEMA_VERSION: u32 = 3;
pub const DEFAULT_SIDEBAR_WIDTH: u32 = 260;
pub const MIN_SIDEBAR_WIDTH: u32 = 180;
pub const MAX_SIDEBAR_WIDTH: u32 = 520;
pub const DEFAULT_RIGHT_DOCK_WIDTH: u32 = 340;
pub const MIN_RIGHT_DOCK_WIDTH: u32 = 220;
pub const MAX_RIGHT_DOCK_WIDTH: u32 = 560;
pub const DEFAULT_EDITOR_SPLIT_RATIO: u32 = 50;
pub const MIN_EDITOR_SPLIT_RATIO: u32 = 20;
pub const MAX_EDITOR_SPLIT_RATIO: u32 = 80;
pub const DEFAULT_TERMINAL_HEIGHT: u32 = 220;
pub const MIN_TERMINAL_HEIGHT: u32 = 120;
pub const MAX_TERMINAL_HEIGHT: u32 = 500;
pub const DEFAULT_FLOATING_WIDTH: u32 = 380;
pub const MIN_FLOATING_WIDTH: u32 = 240;
pub const MAX_FLOATING_WIDTH: u32 = 760;
pub const DEFAULT_FLOATING_HEIGHT: u32 = 360;
pub const MIN_FLOATING_HEIGHT: u32 = 180;
pub const MAX_FLOATING_HEIGHT: u32 = 640;
pub const MAX_RECENT_PROJECTS: usize = 10;

pub const SUPPORTED_PANEL_IDS: &[&str] = &["explorer", "search", "git", "ai-chat", "terminal"];
pub const VALID_DOCK_ZONES: &[&str] = &["left", "right", "bottom", "floating", "hidden"];

fn default_schema_version() -> u32 {
    CURRENT_SCHEMA_VERSION
}

fn default_sidebar_width() -> u32 {
    DEFAULT_SIDEBAR_WIDTH
}

fn default_right_dock_width() -> u32 {
    DEFAULT_RIGHT_DOCK_WIDTH
}

fn default_editor_split_ratio() -> u32 {
    DEFAULT_EDITOR_SPLIT_RATIO
}

fn default_terminal_height() -> u32 {
    DEFAULT_TERMINAL_HEIGHT
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FloatingBounds {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PanelLayoutState {
    pub dock: String,
    #[serde(default)]
    pub order: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub floating: Option<FloatingBounds>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceLayoutState {
    #[serde(default)]
    pub panels: BTreeMap<String, PanelLayoutState>,
    #[serde(default = "default_sidebar_width")]
    pub left_width: u32,
    #[serde(default = "default_right_dock_width")]
    pub right_width: u32,
    #[serde(default = "default_terminal_height")]
    pub bottom_height: u32,
    #[serde(default)]
    pub active_left_panel: Option<String>,
    #[serde(default)]
    pub active_right_panel: Option<String>,
    #[serde(default)]
    pub active_bottom_panel: Option<String>,
}

impl Default for WorkspaceLayoutState {
    fn default() -> Self {
        let mut panels = BTreeMap::new();
        panels.insert(
            "explorer".to_string(),
            PanelLayoutState {
                dock: "left".to_string(),
                order: 0,
                floating: None,
            },
        );
        panels.insert(
            "search".to_string(),
            PanelLayoutState {
                dock: "left".to_string(),
                order: 1,
                floating: None,
            },
        );
        panels.insert(
            "git".to_string(),
            PanelLayoutState {
                dock: "hidden".to_string(),
                order: 0,
                floating: None,
            },
        );
        panels.insert(
            "ai-chat".to_string(),
            PanelLayoutState {
                dock: "hidden".to_string(),
                order: 0,
                floating: None,
            },
        );
        panels.insert(
            "terminal".to_string(),
            PanelLayoutState {
                dock: "hidden".to_string(),
                order: 0,
                floating: None,
            },
        );

        Self {
            panels,
            left_width: DEFAULT_SIDEBAR_WIDTH,
            right_width: DEFAULT_RIGHT_DOCK_WIDTH,
            bottom_height: DEFAULT_TERMINAL_HEIGHT,
            active_left_panel: Some("explorer".to_string()),
            active_right_panel: None,
            active_bottom_panel: None,
        }
    }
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
    #[serde(default)]
    pub layout: Option<WorkspaceLayoutState>,
    #[serde(default)]
    pub active_preset_id: Option<String>,
    #[serde(default)]
    pub previous_preset_id: Option<String>,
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
            layout: Some(WorkspaceLayoutState::default()),
            active_preset_id: None,
            previous_preset_id: None,
        }
    }
}

fn clamp_u32_nonzero(val: u32, default: u32, min: u32, max: u32) -> u32 {
    if val == 0 {
        default
    } else {
        val.clamp(min, max)
    }
}

fn sanitize_floating_bounds(raw: Option<FloatingBounds>, idx: usize) -> Option<FloatingBounds> {
    raw.map(|b| {
        let offset = ((idx % 5) * 28) as i32;
        FloatingBounds {
            x: if b.x <= 0 { 160 + offset } else { b.x.clamp(12, 1600) },
            y: if b.y <= 0 { 96 + offset } else { b.y.clamp(44, 1000) },
            width: clamp_u32_nonzero(b.width, DEFAULT_FLOATING_WIDTH, MIN_FLOATING_WIDTH, MAX_FLOATING_WIDTH),
            height: clamp_u32_nonzero(
                b.height,
                DEFAULT_FLOATING_HEIGHT,
                MIN_FLOATING_HEIGHT,
                MAX_FLOATING_HEIGHT,
            ),
        }
    })
}

fn resolve_active_for_dock(
    panels: &BTreeMap<String, PanelLayoutState>,
    dock: &str,
    candidate: Option<&str>,
) -> Option<String> {
    let mut in_dock: Vec<(&String, u32)> = panels
        .iter()
        .filter(|(_, placement)| placement.dock == dock)
        .map(|(id, placement)| (id, placement.order))
        .collect();
    in_dock.sort_by_key(|(id, order)| (*order, id.as_str()));

    if in_dock.is_empty() {
        return None;
    }
    if let Some(cand) = candidate {
        if in_dock.iter().any(|(id, _)| id.as_str() == cand) {
            return Some(cand.to_string());
        }
    }
    in_dock.first().map(|(id, _)| (*id).clone())
}

pub fn sanitize_layout_state(
    raw: Option<WorkspaceLayoutState>,
    legacy_sidebar_width: u32,
    legacy_terminal_open: bool,
    legacy_terminal_height: u32,
) -> WorkspaceLayoutState {
    let defaults = WorkspaceLayoutState::default();

    let Some(raw_layout) = raw else {
        let mut migrated = defaults;
        migrated.left_width = clamp_u32_nonzero(
            legacy_sidebar_width,
            DEFAULT_SIDEBAR_WIDTH,
            MIN_SIDEBAR_WIDTH,
            MAX_SIDEBAR_WIDTH,
        );
        migrated.bottom_height = clamp_u32_nonzero(
            legacy_terminal_height,
            DEFAULT_TERMINAL_HEIGHT,
            MIN_TERMINAL_HEIGHT,
            MAX_TERMINAL_HEIGHT,
        );
        if legacy_terminal_open {
            migrated.panels.insert(
                "terminal".to_string(),
                PanelLayoutState {
                    dock: "bottom".to_string(),
                    order: 0,
                    floating: None,
                },
            );
            migrated.active_bottom_panel = Some("terminal".to_string());
        }
        return migrated;
    };

    let mut clean_panels = BTreeMap::new();
    let mut floating_idx = 0usize;

    for panel_id in SUPPORTED_PANEL_IDS {
        let fallback = defaults.panels.get(*panel_id).cloned().unwrap();
        let entry = raw_layout.panels.get(*panel_id);
        let dock_valid = entry
            .map(|e| VALID_DOCK_ZONES.contains(&e.dock.as_str()))
            .unwrap_or(false);
        let dock = if dock_valid {
            entry.unwrap().dock.clone()
        } else {
            fallback.dock.clone()
        };
        let order = if dock_valid {
            entry.map(|e| e.order).unwrap_or(fallback.order)
        } else {
            fallback.order
        };
        let floating_raw = entry.and_then(|e| e.floating.clone());
        let floating = if dock == "floating" {
            let f = sanitize_floating_bounds(
                floating_raw.or(Some(FloatingBounds {
                    x: 160 + (floating_idx * 28) as i32,
                    y: 96 + (floating_idx * 28) as i32,
                    width: DEFAULT_FLOATING_WIDTH,
                    height: DEFAULT_FLOATING_HEIGHT,
                })),
                floating_idx,
            );
            floating_idx += 1;
            f
        } else {
            sanitize_floating_bounds(floating_raw, floating_idx)
        };

        clean_panels.insert(
            (*panel_id).to_string(),
            PanelLayoutState {
                dock,
                order,
                floating,
            },
        );
    }

    for dock in VALID_DOCK_ZONES {
        let mut keys: Vec<(u32, String)> = clean_panels
            .iter()
            .filter(|(_, p)| p.dock == *dock)
            .map(|(k, p)| (p.order, k.clone()))
            .collect();
        keys.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.cmp(&b.1)));
        for (idx, (_, key)) in keys.into_iter().enumerate() {
            if let Some(entry) = clean_panels.get_mut(&key) {
                entry.order = idx as u32;
            }
        }
    }

    let left_width = clamp_u32_nonzero(
        raw_layout.left_width,
        DEFAULT_SIDEBAR_WIDTH,
        MIN_SIDEBAR_WIDTH,
        MAX_SIDEBAR_WIDTH,
    );
    let right_width = clamp_u32_nonzero(
        raw_layout.right_width,
        DEFAULT_RIGHT_DOCK_WIDTH,
        MIN_RIGHT_DOCK_WIDTH,
        MAX_RIGHT_DOCK_WIDTH,
    );
    let bottom_height = clamp_u32_nonzero(
        raw_layout.bottom_height,
        DEFAULT_TERMINAL_HEIGHT,
        MIN_TERMINAL_HEIGHT,
        MAX_TERMINAL_HEIGHT,
    );

    let active_left_panel = resolve_active_for_dock(
        &clean_panels,
        "left",
        raw_layout.active_left_panel.as_deref(),
    );
    let active_right_panel = resolve_active_for_dock(
        &clean_panels,
        "right",
        raw_layout.active_right_panel.as_deref(),
    );
    let active_bottom_panel = resolve_active_for_dock(
        &clean_panels,
        "bottom",
        raw_layout.active_bottom_panel.as_deref(),
    );

    WorkspaceLayoutState {
        panels: clean_panels,
        left_width,
        right_width,
        bottom_height,
        active_left_panel,
        active_right_panel,
        active_bottom_panel,
    }
}

fn sanitize_preset_ref(raw: Option<String>) -> Option<String> {
    raw.map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty() && s.len() <= 64 && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_'))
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

/// Remove missing directories/files and out-of-workspace paths and repair invalid layout state.
pub fn sanitize_workspace_state(raw: WorkspaceState) -> WorkspaceState {
    let layout = sanitize_layout_state(
        raw.layout,
        raw.sidebar_width,
        raw.terminal_open,
        raw.terminal_height,
    );
    let sidebar_width = layout.left_width;
    let terminal_height = layout.bottom_height;
    let terminal_open = layout
        .panels
        .get("terminal")
        .map(|p| p.dock != "hidden")
        .unwrap_or(raw.terminal_open);

    let editor_split_ratio = clamp_u32_nonzero(
        raw.editor_split_ratio,
        DEFAULT_EDITOR_SPLIT_RATIO,
        MIN_EDITOR_SPLIT_RATIO,
        MAX_EDITOR_SPLIT_RATIO,
    );
    let recent_projects = sanitize_recent_projects(raw.recent_projects);
    let active_preset_id = sanitize_preset_ref(raw.active_preset_id);
    let previous_preset_id = sanitize_preset_ref(raw.previous_preset_id);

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
            terminal_open,
            terminal_height,
            sidebar_width,
            recent_projects,
            layout: Some(layout),
            active_preset_id,
            previous_preset_id,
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
        terminal_open,
        terminal_height,
        sidebar_width,
        recent_projects,
        layout: Some(layout),
        active_preset_id,
        previous_preset_id,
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
            layout: None,
            ..Default::default()
        };

        let cleaned = sanitize_workspace_state(raw);
        let expected_file = to_display_path(&fs::canonicalize(&existing_file).unwrap());
        assert_eq!(cleaned.sidebar_width, MIN_SIDEBAR_WIDTH);
        assert_eq!(cleaned.open_files, vec![expected_file.clone()]);
        assert_eq!(cleaned.active_file, Some(expected_file));
        assert_eq!(cleaned.layout.as_ref().unwrap().left_width, MIN_SIDEBAR_WIDTH);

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
        assert_eq!(migrated.layout.as_ref().unwrap().left_width, 300);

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
            layout: None,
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
        assert_eq!(
            sanitized.layout.as_ref().unwrap().panels.get("terminal").unwrap().dock,
            "bottom"
        );

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn recovers_safely_from_corrupt_layout_docks_and_out_of_bounds_values() {
        let mut bad_panels = BTreeMap::new();
        bad_panels.insert(
            "explorer".to_string(),
            PanelLayoutState {
                dock: "mars".to_string(),
                order: 99,
                floating: None,
            },
        );
        bad_panels.insert(
            "debug".to_string(),
            PanelLayoutState {
                dock: "left".to_string(),
                order: 0,
                floating: None,
            },
        );
        bad_panels.insert(
            "terminal".to_string(),
            PanelLayoutState {
                dock: "floating".to_string(),
                order: 1,
                floating: Some(FloatingBounds {
                    x: -200,
                    y: -50,
                    width: 50,
                    height: 9999,
                }),
            },
        );

        let repaired = sanitize_layout_state(
            Some(WorkspaceLayoutState {
                panels: bad_panels,
                left_width: 9000,
                right_width: 10,
                bottom_height: 9999,
                active_left_panel: Some("debug".to_string()),
                active_right_panel: Some("terminal".to_string()),
                active_bottom_panel: None,
            }),
            260,
            false,
            220,
        );

        assert!(!repaired.panels.contains_key("debug"));
        assert_eq!(repaired.panels.get("git").unwrap().dock, "hidden");
        assert_eq!(repaired.panels.get("explorer").unwrap().dock, "left");
        assert_eq!(repaired.left_width, MAX_SIDEBAR_WIDTH);
        assert_eq!(repaired.right_width, MIN_RIGHT_DOCK_WIDTH);
        assert_eq!(repaired.bottom_height, MAX_TERMINAL_HEIGHT);
        assert_eq!(repaired.active_left_panel.as_deref(), Some("explorer"));
        assert_eq!(repaired.active_right_panel, None);

        let term_bounds = repaired
            .panels
            .get("terminal")
            .unwrap()
            .floating
            .as_ref()
            .unwrap();
        assert_eq!(term_bounds.width, MIN_FLOATING_WIDTH);
        assert_eq!(term_bounds.height, MAX_FLOATING_HEIGHT);
        assert!(term_bounds.x >= 12 && term_bounds.y >= 44);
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

    #[test]
    fn upgrades_v04_layout_missing_git_panel_cleanly() {
        let legacy_v04_json = r#"{
            "schemaVersion": 3,
            "workspaceRoot": null,
            "openFiles": [],
            "activeFile": null,
            "layout": {
                "panels": {
                    "explorer": { "dock": "left", "order": 0 },
                    "search": { "dock": "left", "order": 1 },
                    "ai-chat": { "dock": "right", "order": 0 },
                    "terminal": { "dock": "hidden", "order": 0 }
                },
                "leftWidth": 280,
                "rightWidth": 360,
                "bottomHeight": 220,
                "activeLeftPanel": "explorer",
                "activeRightPanel": "ai-chat",
                "activeBottomPanel": null
            }
        }"#;
        let parsed: WorkspaceState = serde_json::from_str(legacy_v04_json).unwrap();
        let sanitized = sanitize_workspace_state(parsed);
        let layout = sanitized.layout.unwrap();
        assert_eq!(layout.panels.get("git").unwrap().dock, "hidden");
        assert_eq!(layout.panels.get("ai-chat").unwrap().dock, "right");
        assert_eq!(layout.left_width, 280);
    }
}
