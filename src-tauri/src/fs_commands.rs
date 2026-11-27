use crate::logger::DiagnosticLogger;
use crate::watcher::WorkspaceWatcherState;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, State};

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

pub fn validate_entry_name(name: &str) -> Result<String, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() || trimmed == "." || trimmed == ".." {
        return Err("Name cannot be empty, '.', or '..'.".to_string());
    }
    if trimmed.contains('/') || trimmed.contains('\\') || trimmed.contains('\0') {
        return Err("Name cannot contain path separators.".to_string());
    }
    if trimmed.chars().any(|ch| matches!(ch, '<' | '>' | ':' | '"' | '|' | '?' | '*')) {
        return Err("Name contains unsupported filename characters.".to_string());
    }
    if trimmed.ends_with('.') || trimmed.ends_with(' ') {
        return Err("Name cannot end with a dot or space on Windows.".to_string());
    }
    Ok(trimmed.to_string())
}

fn read_directory_entries(
    canonical_root: &Path,
    canonical_dir: &Path,
) -> Result<Vec<FileTreeEntry>, String> {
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

fn create_file_in_root(
    canonical_root: &Path,
    parent_dir: &str,
    name: &str,
) -> Result<FileTreeEntry, String> {
    let clean_name = validate_entry_name(name)?;
    let canonical_parent = resolve_within_root(canonical_root, parent_dir)?;
    if !canonical_parent.is_dir() {
        return Err("Target parent is not a directory.".to_string());
    }

    let destination = canonical_parent.join(&clean_name);
    fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&destination)
        .map_err(|e| format!("Failed creating file '{clean_name}': {e}"))?;

    let canonical_created = resolve_within_root(canonical_root, &destination.to_string_lossy())?;
    Ok(FileTreeEntry {
        name: clean_name,
        path: to_display_path(&canonical_created),
        is_dir: false,
    })
}

fn create_directory_in_root(
    canonical_root: &Path,
    parent_dir: &str,
    name: &str,
) -> Result<FileTreeEntry, String> {
    let clean_name = validate_entry_name(name)?;
    let canonical_parent = resolve_within_root(canonical_root, parent_dir)?;
    if !canonical_parent.is_dir() {
        return Err("Target parent is not a directory.".to_string());
    }

    let destination = canonical_parent.join(&clean_name);
    if destination.exists() {
        return Err(format!("'{clean_name}' already exists."));
    }
    fs::create_dir(&destination)
        .map_err(|e| format!("Failed creating folder '{clean_name}': {e}"))?;

    let canonical_created = resolve_within_root(canonical_root, &destination.to_string_lossy())?;
    Ok(FileTreeEntry {
        name: clean_name,
        path: to_display_path(&canonical_created),
        is_dir: true,
    })
}

fn rename_entry_in_root(
    canonical_root: &Path,
    target_path: &str,
    new_name: &str,
) -> Result<FileTreeEntry, String> {
    let clean_name = validate_entry_name(new_name)?;
    let canonical_target = resolve_within_root(canonical_root, target_path)?;
    if canonical_target == canonical_root {
        return Err("Cannot rename the open project folder.".to_string());
    }

    let parent = canonical_target
        .parent()
        .ok_or_else(|| "Target has no parent directory.".to_string())?;
    if !parent.starts_with(canonical_root) {
        return Err("Access denied: target parent is outside the workspace.".to_string());
    }

    let destination = parent.join(&clean_name);
    if destination != canonical_target && destination.exists() {
        return Err(format!("'{clean_name}' already exists."));
    }

    let is_dir = canonical_target.is_dir();
    fs::rename(&canonical_target, &destination)
        .map_err(|e| format!("Failed renaming entry: {e}"))?;

    let canonical_dest = resolve_within_root(canonical_root, &destination.to_string_lossy())?;
    Ok(FileTreeEntry {
        name: clean_name,
        path: to_display_path(&canonical_dest),
        is_dir,
    })
}

fn delete_entry_in_root(canonical_root: &Path, target_path: &str) -> Result<(), String> {
    let canonical_target = resolve_within_root(canonical_root, target_path)?;
    if canonical_target == canonical_root {
        return Err("Cannot delete the open project folder.".to_string());
    }

    if canonical_target.is_dir() {
        fs::remove_dir_all(&canonical_target)
            .map_err(|e| format!("Failed deleting folder: {e}"))?;
    } else {
        fs::remove_file(&canonical_target).map_err(|e| format!("Failed deleting file: {e}"))?;
    }
    Ok(())
}

#[tauri::command]
pub fn open_workspace(
    app: AppHandle,
    path: String,
    session: State<'_, WorkspaceSessionState>,
    watcher: State<'_, WorkspaceWatcherState>,
    logger: State<'_, DiagnosticLogger>,
) -> Result<OpenWorkspaceResult, String> {
    let canonical_root = fs::canonicalize(&path).map_err(|e| {
        logger.log(
            "WARN",
            &format!("Failed to canonicalize workspace folder: {e}"),
        );
        format!("Could not open folder: {e}")
    })?;

    if !canonical_root.is_dir() {
        return Err("Selected path is not a directory.".to_string());
    }

    let entries = read_directory_entries(&canonical_root, &canonical_root)?;
    let root_path = to_display_path(&canonical_root);

    {
        let mut guard = session
            .0
            .lock()
            .map_err(|_| "Workspace session lock poisoned.".to_string())?;
        *guard = Some(canonical_root.clone());
    }

    if let Err(watch_err) = watcher.start_watching(app, canonical_root) {
        logger.log("WARN", &watch_err);
    }

    logger.log("INFO", "Opened project folder");
    Ok(OpenWorkspaceResult { root_path, entries })
}

#[tauri::command]
pub fn list_directory(
    dir_path: String,
    session: State<'_, WorkspaceSessionState>,
) -> Result<Vec<FileTreeEntry>, String> {
    let root = {
        let guard = session
            .0
            .lock()
            .map_err(|_| "Workspace session lock poisoned.".to_string())?;
        guard
            .as_ref()
            .cloned()
            .ok_or_else(|| "No active project folder is open.".to_string())?
    };

    let canonical_dir = resolve_within_root(&root, &dir_path)?;
    if !canonical_dir.is_dir() {
        return Err("Target path is not a directory.".to_string());
    }

    read_directory_entries(&root, &canonical_dir)
}

#[tauri::command]
pub fn read_text_file(
    file_path: String,
    session: State<'_, WorkspaceSessionState>,
    logger: State<'_, DiagnosticLogger>,
) -> Result<String, String> {
    let root = {
        let guard = session
            .0
            .lock()
            .map_err(|_| "Workspace session lock poisoned.".to_string())?;
        guard
            .as_ref()
            .cloned()
            .ok_or_else(|| "No active project folder is open.".to_string())?
    };

    let canonical_file = resolve_within_root(&root, &file_path)?;
    if !canonical_file.is_file() {
        return Err("Target path is not a readable file.".to_string());
    }

    let metadata =
        fs::metadata(&canonical_file).map_err(|e| format!("Failed to inspect file: {e}"))?;
    if metadata.len() > MAX_FILE_BYTES {
        return Err("File exceeds the 5 MB editor limit.".to_string());
    }

    let bytes = fs::read(&canonical_file).map_err(|e| {
        logger.log("ERROR", &format!("Failed reading file: {e}"));
        format!("Failed to read file: {e}")
    })?;

    String::from_utf8(bytes)
        .map_err(|_| "Cannot open non-UTF-8 or binary file in the editor.".to_string())
}

#[tauri::command]
pub fn write_text_file(
    file_path: String,
    content: String,
    session: State<'_, WorkspaceSessionState>,
    logger: State<'_, DiagnosticLogger>,
) -> Result<(), String> {
    let root = {
        let guard = session
            .0
            .lock()
            .map_err(|_| "Workspace session lock poisoned.".to_string())?;
        guard
            .as_ref()
            .cloned()
            .ok_or_else(|| "No active project folder is open.".to_string())?
    };

    let canonical_file = resolve_within_root(&root, &file_path)?;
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

#[tauri::command]
pub fn create_file(
    parent_dir: String,
    name: String,
    session: State<'_, WorkspaceSessionState>,
    logger: State<'_, DiagnosticLogger>,
) -> Result<FileTreeEntry, String> {
    let root = {
        let guard = session
            .0
            .lock()
            .map_err(|_| "Workspace session lock poisoned.".to_string())?;
        guard
            .as_ref()
            .cloned()
            .ok_or_else(|| "No active project folder is open.".to_string())?
    };

    let created = create_file_in_root(&root, &parent_dir, &name).map_err(|e| {
        logger.log("WARN", &e);
        e
    })?;
    logger.log("INFO", "Created file in workspace");
    Ok(created)
}

#[tauri::command]
pub fn create_directory(
    parent_dir: String,
    name: String,
    session: State<'_, WorkspaceSessionState>,
    logger: State<'_, DiagnosticLogger>,
) -> Result<FileTreeEntry, String> {
    let root = {
        let guard = session
            .0
            .lock()
            .map_err(|_| "Workspace session lock poisoned.".to_string())?;
        guard
            .as_ref()
            .cloned()
            .ok_or_else(|| "No active project folder is open.".to_string())?
    };

    let created = create_directory_in_root(&root, &parent_dir, &name).map_err(|e| {
        logger.log("WARN", &e);
        e
    })?;
    logger.log("INFO", "Created folder in workspace");
    Ok(created)
}

#[tauri::command]
pub fn rename_entry(
    target_path: String,
    new_name: String,
    session: State<'_, WorkspaceSessionState>,
    logger: State<'_, DiagnosticLogger>,
) -> Result<FileTreeEntry, String> {
    let root = {
        let guard = session
            .0
            .lock()
            .map_err(|_| "Workspace session lock poisoned.".to_string())?;
        guard
            .as_ref()
            .cloned()
            .ok_or_else(|| "No active project folder is open.".to_string())?
    };

    let renamed = rename_entry_in_root(&root, &target_path, &new_name).map_err(|e| {
        logger.log("WARN", &e);
        e
    })?;
    logger.log("INFO", "Renamed workspace entry");
    Ok(renamed)
}

#[tauri::command]
pub fn delete_entry(
    target_path: String,
    session: State<'_, WorkspaceSessionState>,
    logger: State<'_, DiagnosticLogger>,
) -> Result<(), String> {
    let root = {
        let guard = session
            .0
            .lock()
            .map_err(|_| "Workspace session lock poisoned.".to_string())?;
        guard
            .as_ref()
            .cloned()
            .ok_or_else(|| "No active project folder is open.".to_string())?
    };

    delete_entry_in_root(&root, &target_path).map_err(|e| {
        logger.log("WARN", &e);
        e
    })?;
    logger.log("INFO", "Deleted workspace entry");
    Ok(())
}

#[tauri::command]
pub fn reveal_in_explorer(
    target_path: String,
    session: State<'_, WorkspaceSessionState>,
) -> Result<(), String> {
    let root = {
        let guard = session
            .0
            .lock()
            .map_err(|_| "Workspace session lock poisoned.".to_string())?;
        guard
            .as_ref()
            .cloned()
            .ok_or_else(|| "No active project folder is open.".to_string())?
    };

    let canonical_target = resolve_within_root(&root, &target_path)?;
    let display = to_display_path(&canonical_target);

    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer.exe")
            .arg(format!("/select,{display}"))
            .spawn()
            .map_err(|e| format!("Failed opening File Explorer: {e}"))?;
        return Ok(());
    }

    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .args(["-R", &display])
            .spawn()
            .map_err(|e| format!("Failed revealing file in Finder: {e}"))?;
        return Ok(());
    }

    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    {
        let dir = if canonical_target.is_dir() {
            display
        } else {
            canonical_target
                .parent()
                .map(to_display_path)
                .unwrap_or(display)
        };
        std::process::Command::new("xdg-open")
            .arg(&dir)
            .spawn()
            .map_err(|e| format!("Failed opening file manager: {e}"))?;
        Ok(())
    }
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

    #[test]
    fn creates_renames_and_deletes_entries_within_root() {
        let root_dir = make_temp_dir("crud");
        let canonical_root = fs::canonicalize(&root_dir).unwrap();
        let root_str = to_display_path(&canonical_root);

        let dir_entry = create_directory_in_root(&canonical_root, &root_str, "nested").unwrap();
        assert!(dir_entry.is_dir);

        let file_entry = create_file_in_root(&canonical_root, &dir_entry.path, "hello.ts").unwrap();
        assert!(!file_entry.is_dir);

        assert!(create_file_in_root(&canonical_root, &dir_entry.path, "hello.ts").is_err());

        let renamed = rename_entry_in_root(&canonical_root, &file_entry.path, "world.ts").unwrap();
        assert_eq!(renamed.name, "world.ts");
        assert!(Path::new(&renamed.path).is_file());

        delete_entry_in_root(&canonical_root, &renamed.path).unwrap();
        assert!(!Path::new(&renamed.path).exists());

        delete_entry_in_root(&canonical_root, &dir_entry.path).unwrap();
        assert!(!Path::new(&dir_entry.path).exists());

        let _ = fs::remove_dir_all(&root_dir);
    }

    #[test]
    fn rejects_invalid_names_and_root_mutations() {
        let root_dir = make_temp_dir("invalid");
        let canonical_root = fs::canonicalize(&root_dir).unwrap();
        let root_str = to_display_path(&canonical_root);

        assert!(validate_entry_name("").is_err());
        assert!(validate_entry_name("..").is_err());
        assert!(validate_entry_name("a/b").is_err());
        assert!(validate_entry_name(r"a\b").is_err());
        assert!(validate_entry_name("bad?.txt").is_err());
        assert!(rename_entry_in_root(&canonical_root, &root_str, "other").is_err());
        assert!(delete_entry_in_root(&canonical_root, &root_str).is_err());

        let _ = fs::remove_dir_all(&root_dir);
    }
}
