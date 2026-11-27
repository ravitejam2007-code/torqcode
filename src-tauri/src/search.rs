use crate::fs_commands::{to_display_path, WorkspaceSessionState};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;
use tauri::State;
use walkdir::{DirEntry, WalkDir};

const MAX_SEARCH_FILE_BYTES: u64 = 2 * 1024 * 1024;
const DEFAULT_MAX_RESULTS: usize = 500;
const MAX_ALLOWED_RESULTS: usize = 2000;
const MAX_PREVIEW_CHARS: usize = 240;
const IGNORED_SEARCH_DIRS: &[&str] = &[".git", "node_modules", "target", "dist", ".vite"];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SearchMatch {
    pub file_path: String,
    pub relative_path: String,
    pub line: usize,
    pub column: usize,
    pub line_text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SearchResult {
    pub matches: Vec<SearchMatch>,
    pub total_matches: usize,
    pub truncated: bool,
    pub files_searched: usize,
}

fn is_searchable_entry(entry: &DirEntry, root: &Path) -> bool {
    if entry.path() == root {
        return true;
    }
    if entry.file_type().is_dir() {
        let name = entry.file_name().to_string_lossy();
        return !IGNORED_SEARCH_DIRS.iter().any(|ignored| *ignored == name);
    }
    true
}

fn is_probably_binary(bytes: &[u8]) -> bool {
    let sample_len = bytes.len().min(8192);
    bytes[..sample_len].contains(&0)
}

fn truncate_preview(line: &str) -> String {
    let trimmed = line.trim_end_matches(&['\r', '\n'][..]);
    let mut out = String::new();
    for (idx, ch) in trimmed.chars().enumerate() {
        if idx >= MAX_PREVIEW_CHARS {
            out.push_str("...");
            break;
        }
        out.push(ch);
    }
    out
}

pub fn run_workspace_search(
    canonical_root: &Path,
    query: &str,
    case_sensitive: bool,
    max_results: usize,
) -> Result<SearchResult, String> {
    if query.is_empty() {
        return Ok(SearchResult {
            matches: Vec::new(),
            total_matches: 0,
            truncated: false,
            files_searched: 0,
        });
    }

    let limit = max_results.clamp(1, MAX_ALLOWED_RESULTS);
    let needle_lower = if case_sensitive {
        String::new()
    } else {
        query.to_lowercase()
    };

    let mut matches = Vec::new();
    let mut files_searched = 0usize;
    let mut truncated = false;

    let walker = WalkDir::new(canonical_root)
        .follow_links(false)
        .into_iter()
        .filter_entry(|entry| is_searchable_entry(entry, canonical_root));

    for item in walker {
        let entry = match item {
            Ok(e) => e,
            Err(_) => continue,
        };
        if !entry.file_type().is_file() {
            continue;
        }
        let Ok(metadata) = entry.metadata() else {
            continue;
        };
        if metadata.len() == 0 || metadata.len() > MAX_SEARCH_FILE_BYTES {
            continue;
        }

        let Ok(bytes) = fs::read(entry.path()) else {
            continue;
        };
        if is_probably_binary(&bytes) {
            continue;
        }
        let Ok(text) = String::from_utf8(bytes) else {
            continue;
        };

        files_searched += 1;
        let canonical_file = match fs::canonicalize(entry.path()) {
            Ok(p) if p.starts_with(canonical_root) => p,
            _ => continue,
        };
        let file_path = to_display_path(&canonical_file);
        let relative_path = canonical_file
            .strip_prefix(canonical_root)
            .map(|rel| rel.to_string_lossy().into_owned())
            .unwrap_or_else(|_| file_path.clone());

        for (line_idx, raw_line) in text.lines().enumerate() {
            let match_col = if case_sensitive {
                raw_line
                    .find(query)
                    .map(|byte_offset| raw_line[..byte_offset].chars().count() + 1)
            } else {
                let lower_line = raw_line.to_lowercase();
                lower_line
                    .find(&needle_lower)
                    .map(|byte_offset| lower_line[..byte_offset].chars().count() + 1)
            };

            if let Some(column) = match_col {
                matches.push(SearchMatch {
                    file_path: file_path.clone(),
                    relative_path: relative_path.clone(),
                    line: line_idx + 1,
                    column,
                    line_text: truncate_preview(raw_line),
                });

                if matches.len() >= limit {
                    truncated = true;
                    break;
                }
            }
        }

        if truncated {
            break;
        }
    }

    let total_matches = matches.len();
    Ok(SearchResult {
        matches,
        total_matches,
        truncated,
        files_searched,
    })
}

#[tauri::command]
pub async fn search_in_workspace(
    query: String,
    case_sensitive: bool,
    max_results: Option<usize>,
    session: State<'_, WorkspaceSessionState>,
) -> Result<SearchResult, String> {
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

    let limit = max_results.unwrap_or(DEFAULT_MAX_RESULTS);
    tauri::async_runtime::spawn_blocking(move || {
        run_workspace_search(&root, &query, case_sensitive, limit)
    })
    .await
    .map_err(|e| format!("Search task failed: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_temp_dir(name: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("torqcode_search_test_{name}_{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn searches_case_insensitive_and_ignores_build_and_binary_files() {
        let root_dir = make_temp_dir("basic");
        fs::create_dir_all(root_dir.join("src")).unwrap();
        fs::create_dir_all(root_dir.join("node_modules")).unwrap();
        fs::write(root_dir.join("src").join("main.ts"), "const TorqToken = 42;\nconst other = 1;\n").unwrap();
        fs::write(root_dir.join("node_modules").join("dep.ts"), "const torqToken = 99;\n").unwrap();
        fs::write(root_dir.join("bin.dat"), b"torq\x00binary").unwrap();

        let canonical_root = fs::canonicalize(&root_dir).unwrap();
        let res = run_workspace_search(&canonical_root, "torqtoken", false, 50).unwrap();
        assert_eq!(res.total_matches, 1);
        assert_eq!(res.matches[0].line, 1);
        assert_eq!(res.matches[0].column, 7);
        assert!(!res.truncated);

        let res_sensitive = run_workspace_search(&canonical_root, "torqtoken", true, 50).unwrap();
        assert_eq!(res_sensitive.total_matches, 0);

        let _ = fs::remove_dir_all(&root_dir);
    }

    #[test]
    fn truncates_at_max_results() {
        let root_dir = make_temp_dir("truncate");
        fs::write(root_dir.join("a.txt"), "hit\nhit\nhit\nhit\n").unwrap();

        let canonical_root = fs::canonicalize(&root_dir).unwrap();
        let res = run_workspace_search(&canonical_root, "hit", true, 2).unwrap();
        assert_eq!(res.total_matches, 2);
        assert!(res.truncated);

        let _ = fs::remove_dir_all(&root_dir);
    }
}
