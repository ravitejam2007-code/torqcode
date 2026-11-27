use crate::logger::DiagnosticLogger;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::State;

const MAX_FILE_BYTES: u64 = 5 * 1024 * 1024;
const IGNORED_DIR_NAMES: &[&str] = &[".git", "node_modules", "target"];

#[derive(Default)]
pub struct WorkspaceSessionState(pub Mutex<Option<PathBuf>>);

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FileTreeEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct OpenWorkspaceResult {
    pub root_path: String,
    pub entries: Vec<FileTreeEntry>,
}

/// Strip Windows extended-length verbatim path prefixes (`\\?\`) for clean UI paths.
pub fn to_display_path(path: &Path) -> String {
    let raw = path.to_string_lossy();
    if let Some(unc_rest) = raw.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{unc_rest}")
    } else if let Some(rest) = raw.strip_prefix(r"\\?\") {
        rest.to_string()
    } else {
        raw.into_owned()
    }
}

/// Resolve an existing target path and verify it stays strictly inside `canonical_root`.
pub fn resolve_within_root(canonical_root: &Path, target: &str) -> Result<PathBuf, String> {
    let canonical_target =
        fs::canonicalize(target).map_err(|e| format!("Path not accessible: {e}"))?;
    if !canonical_target.starts_with(canonical_root) {
        return Err("Access denied: path is outside the active project folder.".to_string());
    }
    Ok(canonical_target)
}

fn read_directory_entries(canonical_root: &Path, canonical_dir: &Path) -> Result<Vec<FileTreeEntry>, String> {
    let read_dir =
        fs::read_dir(canonical_dir).map_err(|e| format!("Failed to read directory: {e}"))?;
    let mut entries = Vec::new();

    for item in read_dir {
        let entry = match item {
            Ok(e) => e,
            Err(_) => continue,
        };
        let file_name = entry.file_name().to_string_lossy().into_owned();
        if IGNORED_DIR_NAMES.contains(&file_name.as_str()) {
            continue;
        }

        let canonical_entry = match fs::canonicalize(entry.path()) {
            Ok(p) => p,
            Err(_) => continue,
        };
        if !canonical_entry.starts_with(canonical_root) {
            continue;
        }

        let is_dir = canonical_entry.is_dir();
        let is_file = canonical_entry.is_file();
        if !is_dir && !is_file {
            continue;
        }

        entries.push(FileTreeEntry {
            name: file_name,
            path: to_display_path(&canonical_entry),
            is_dir,
        });
    }

    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
            .then_with(|| a.name.cmp(&b.name))
    });

    Ok(entries)
}

#[tauri::command]
pub fn open_workspace(
    path: String,
    session: State<'_, WorkspaceSessionState>,
    logger: State<'_, DiagnosticLogger>,
) -> Result<OpenWorkspaceResult, String> {
    let canonical_root = fs::canonicalize(&path).map_err(|e| {
        logger.log("WARN", &format!("Failed to canonicalize workspace folder: {e}"));
        format!("Could not open folder: {e}")
    })?;

    if !canonical_root.is_dir() {
        return Err("Selected path is not a directory.".to_string());
    }

    let entries = read_directory_entries(&canonical_root, &canonical_root)?;
    let root_path = to_display_path(&canonical_root);

    let mut guard = session
        .0
        .lock()
        .map_err(|_| "Workspace session lock poisoned.".to_string())?;
    *guard = Some(canonical_root);

    logger.log("INFO", "Opened project folder");
    Ok(OpenWorkspaceResult { root_path, entries })
}

#[tauri::command]
pub fn list_directory(
    dir_path: String,
    session: State<'_, WorkspaceSessionState>,
) -> Result<Vec<FileTreeEntry>, String> {
    let guard = session
        .0
        .lock()
        .map_err(|_| "Workspace session lock poisoned.".to_string())?;
    let root = guard
        .as_ref()
        .ok_or_else(|| "No active project folder is open.".to_string())?;

    let canonical_dir = resolve_within_root(root, &dir_path)?;
    if !canonical_dir.is_dir() {
        return Err("Target path is not a directory.".to_string());
    }

    read_directory_entries(root, &canonical_dir)
}

#[tauri::command]
pub fn read_text_file(
    file_path: String,
    session: State<'_, WorkspaceSessionState>,
    logger: State<'_, DiagnosticLogger>,
) -> Result<String, String> {
    let guard = session
        .0
        .lock()
        .map_err(|_| "Workspace session lock poisoned.".to_string())?;
    let root = guard
        .as_ref()
        .ok_or_else(|| "No active project folder is open.".to_string())?;

    let canonical_file = resolve_within_root(root, &file_path)?;
    if !canonical_file.is_file() {
        return Err("Target path is not a readable file.".to_string());
    }

    let metadata =
        fs::metadata(&canonical_file).map_err(|e| format!("Failed to inspect file: {e}"))?;
    if metadata.len() > MAX_FILE_BYTES {
        return Err("File exceeds the 5 MB v0.1 prototype limit.".to_string());
    }

    let bytes = fs::read(&canonical_file).map_err(|e| {
        logger.log("ERROR", &format!("Failed reading file: {e}"));
        format!("Failed to read file: {e}")
    })?;

    String::from_utf8(bytes).map_err(|_| {
        "Cannot open non-UTF-8 or binary file in the v0.1 prototype editor.".to_string()
    })
}

#[tauri::command]
pub fn write_text_file(
    file_path: String,
    content: String,
    session: State<'_, WorkspaceSessionState>,
    logger: State<'_, DiagnosticLogger>,
) -> Result<(), String> {
    let guard = session
        .0
        .lock()
        .map_err(|_| "Workspace session lock poisoned.".to_string())?;
    let root = guard
        .as_ref()
        .ok_or_else(|| "No active project folder is open.".to_string())?;

    let canonical_file = resolve_within_root(root, &file_path)?;
    if !canonical_file.is_file() {
        return Err("Target path is not an existing editable file.".to_string());
    }

    fs::write(&canonical_file, content.as_bytes()).map_err(|e| {
        logger.log("ERROR", &format!("Failed saving file: {e}"));
        format!("Failed to save file: {e}")
    })?;

    logger.log("INFO", "Saved file successfully");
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
        let dir = std::env::temp_dir().join(format!("torqcode_fs_test_{name}_{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn rejects_paths_outside_workspace_root() {
        let root_dir = make_temp_dir("root");
        let outside_dir = make_temp_dir("outside");
        let outside_file = outside_dir.join("secret.txt");
        fs::write(&outside_file, "nope").unwrap();

        let canonical_root = fs::canonicalize(&root_dir).unwrap();
        let result = resolve_within_root(&canonical_root, outside_file.to_str().unwrap());
        assert!(result.is_err());

        let _ = fs::remove_dir_all(&root_dir);
        let _ = fs::remove_dir_all(&outside_dir);
    }

    #[test]
    fn sorts_directories_before_files_and_skips_ignored_dirs() {
        let root_dir = make_temp_dir("sort");
        fs::create_dir_all(root_dir.join("src")).unwrap();
        fs::create_dir_all(root_dir.join("node_modules")).unwrap();
        fs::create_dir_all(root_dir.join(".git")).unwrap();
        fs::write(root_dir.join("zeta.txt"), "z").unwrap();
        fs::write(root_dir.join("Alpha.ts"), "a").unwrap();

        let canonical_root = fs::canonicalize(&root_dir).unwrap();
        let entries = read_directory_entries(&canonical_root, &canonical_root).unwrap();
        let names: Vec<String> = entries.into_iter().map(|e| e.name).collect();

        assert_eq!(names, vec!["src", "Alpha.ts", "zeta.txt"]);

        let _ = fs::remove_dir_all(&root_dir);
    }
}
