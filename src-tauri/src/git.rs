use crate::fs_commands::WorkspaceSessionState;
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use tauri::State;

const MAX_DIFF_CONTENT_BYTES: usize = 512 * 1024;
const MAX_PATCH_CHARS: usize = 250_000;
const MAX_COMMIT_MESSAGE_CHARS: usize = 8192;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GitStatusEntry {
    pub path: String,
    pub orig_path: Option<String>,
    pub index_status: char,
    pub worktree_status: char,
    pub staged: bool,
    pub unstaged: bool,
    pub untracked: bool,
    pub conflicted: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GitStatusSnapshot {
    pub available: bool,
    pub is_repo: bool,
    pub repo_root: Option<String>,
    pub branch: String,
    pub ahead: u32,
    pub behind: u32,
    pub has_head: bool,
    pub entries: Vec<GitStatusEntry>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GitDiffPayload {
    pub path: String,
    pub staged: bool,
    pub original_label: String,
    pub modified_label: String,
    pub original_content: String,
    pub modified_content: String,
    pub unified_patch: String,
    pub is_binary: bool,
    pub truncated: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GitCommitResult {
    pub branch: String,
    pub summary: String,
}

fn build_git_command(cwd: &Path, args: &[&str]) -> Command {
    let mut cmd = Command::new("git");
    cmd.current_dir(cwd);
    cmd.env("GIT_TERMINAL_PROMPT", "0");
    cmd.env("GCM_INTERACTIVE", "never");
    cmd.env("LC_ALL", "C");
    cmd.arg("-c").arg("core.quotepath=false");
    cmd.args(args);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

fn run_git_bytes(cwd: &Path, args: &[&str]) -> Result<std::process::Output, String> {
    build_git_command(cwd, args)
        .output()
        .map_err(|err| {
            if err.kind() == ErrorKind::NotFound {
                "Git CLI ('git') was not found on PATH.".to_string()
            } else {
                format!("Failed to invoke Git: {err}")
            }
        })
}

fn is_probably_binary(bytes: &[u8]) -> bool {
    let sample_len = bytes.len().min(8192);
    bytes[..sample_len].contains(&0)
}

fn decode_capped_utf8(bytes: &[u8], max_bytes: usize) -> (String, bool) {
    let truncated = bytes.len() > max_bytes;
    let slice = if truncated { &bytes[..max_bytes] } else { bytes };
    let text = String::from_utf8_lossy(slice).into_owned();
    (text, truncated)
}

fn cap_patch_text(raw: &str) -> (String, bool) {
    if raw.chars().count() <= MAX_PATCH_CHARS {
        return (raw.to_string(), false);
    }
    let truncated: String = raw.chars().take(MAX_PATCH_CHARS).collect();
    (
        format!("{truncated}\n\n... [Diff truncated cleanly after {MAX_PATCH_CHARS} characters] ..."),
        true,
    )
}

pub fn validate_git_relative_path(canonical_root: &Path, raw_path: &str) -> Result<String, String> {
    if raw_path.trim().is_empty() {
        return Err("File path cannot be empty.".to_string());
    }
    if raw_path.contains('\0')
        || raw_path.contains('\r')
        || raw_path.contains('\n')
        || raw_path.chars().any(|ch| ch.is_control())
    {
        return Err("File path contains disallowed control characters.".to_string());
    }
    if raw_path.starts_with('-') {
        return Err("File path cannot begin with '-'.".to_string());
    }

    let bytes = raw_path.as_bytes();
    if bytes.len() >= 2 && bytes[1] == b':' {
        return Err("Absolute drive paths are not allowed for Git operations.".to_string());
    }
    if raw_path.starts_with('/') || raw_path.starts_with('\\') {
        return Err("Rooted paths are not allowed for Git operations.".to_string());
    }

    let normalized = raw_path.replace('\\', "/");
    let mut segments = Vec::new();
    for seg in normalized.split('/') {
        if seg.is_empty() || seg == "." || seg == ".." {
            return Err(format!("Invalid relative path segment in '{raw_path}'."));
        }
        if seg.eq_ignore_ascii_case(".git") {
            return Err("Direct access to .git metadata is not allowed.".to_string());
        }
        segments.push(seg);
    }

    if segments.is_empty() {
        return Err("File path cannot be empty.".to_string());
    }

    let mut joined = canonical_root.to_path_buf();
    for seg in &segments {
        joined.push(seg);
    }

    if fs::symlink_metadata(&joined).is_ok() {
        let canonical_target = fs::canonicalize(&joined)
            .map_err(|e| format!("Failed resolving path '{normalized}': {e}"))?;
        if !canonical_target.starts_with(canonical_root) {
            return Err(format!(
                "Access denied: '{normalized}' resolves outside the active workspace."
            ));
        }
    } else {
        let mut cursor = joined.parent();
        while let Some(parent) = cursor {
            if fs::symlink_metadata(parent).is_ok() {
                let canonical_parent = fs::canonicalize(parent)
                    .map_err(|e| format!("Failed resolving parent for '{normalized}': {e}"))?;
                if !canonical_parent.starts_with(canonical_root) {
                    return Err(format!(
                        "Access denied: '{normalized}' escapes the active workspace."
                    ));
                }
                break;
            }
            cursor = parent.parent();
        }
    }

    Ok(segments.join("/"))
}

pub fn parse_branch_header(header: &str) -> (String, u32, u32) {
    let trimmed = header.trim();
    if let Some(rest) = trimmed.strip_prefix("No commits yet on ") {
        return (rest.trim().to_string(), 0, 0);
    }
    if let Some(rest) = trimmed.strip_prefix("Initial commit on ") {
        return (rest.trim().to_string(), 0, 0);
    }
    if trimmed == "HEAD (no branch)" {
        return ("HEAD (detached)".to_string(), 0, 0);
    }

    let mut ahead = 0u32;
    let mut behind = 0u32;

    let branch_part = if let Some(bracket_idx) = trimmed.rfind(" [") {
        let meta = trimmed[bracket_idx + 2..].trim_end_matches(']');
        for item in meta.split(',') {
            let clean = item.trim();
            if let Some(num) = clean.strip_prefix("ahead ") {
                ahead = num.trim().parse::<u32>().unwrap_or(0);
            } else if let Some(num) = clean.strip_prefix("behind ") {
                behind = num.trim().parse::<u32>().unwrap_or(0);
            }
        }
        &trimmed[..bracket_idx]
    } else {
        trimmed
    };

    let branch_name = branch_part
        .split("...")
        .next()
        .unwrap_or(branch_part)
        .trim();

    (
        if branch_name.is_empty() {
            "HEAD".to_string()
        } else {
            branch_name.to_string()
        },
        ahead,
        behind,
    )
}

pub fn parse_porcelain_z_status(
    bytes: &[u8],
    repo_prefix: &str,
) -> (String, u32, u32, Vec<GitStatusEntry>) {
    let tokens: Vec<&[u8]> = bytes.split(|&b| b == 0).collect();
    let mut branch = String::new();
    let mut ahead = 0u32;
    let mut behind = 0u32;
    let mut entries = Vec::new();
    let normalized_prefix = repo_prefix.replace('\\', "/");

    let mut idx = 0usize;
    while idx < tokens.len() {
        let token = tokens[idx];
        if token.is_empty() {
            idx += 1;
            continue;
        }

        if let Some(header_bytes) = token.strip_prefix(b"## ") {
            let header = String::from_utf8_lossy(header_bytes);
            let (b, a, bh) = parse_branch_header(&header);
            branch = b;
            ahead = a;
            behind = bh;
            idx += 1;
            continue;
        }

        if token.len() < 4 || token[2] != b' ' {
            idx += 1;
            continue;
        }

        let index_status = token[0] as char;
        let worktree_status = token[1] as char;
        let raw_path = String::from_utf8_lossy(&token[3..]).replace('\\', "/");

        let has_orig = matches!(index_status, 'R' | 'C') || matches!(worktree_status, 'R' | 'C');
        let orig_raw = if has_orig && idx + 1 < tokens.len() {
            idx += 1;
            Some(String::from_utf8_lossy(tokens[idx]).replace('\\', "/"))
        } else {
            None
        };
        idx += 1;

        let rel_path = if normalized_prefix.is_empty() {
            raw_path
        } else if let Some(stripped) = raw_path.strip_prefix(&normalized_prefix) {
            stripped.to_string()
        } else {
            continue;
        };

        if rel_path.is_empty() {
            continue;
        }

        let orig_path = orig_raw.and_then(|orig| {
            if normalized_prefix.is_empty() {
                Some(orig)
            } else {
                orig.strip_prefix(&normalized_prefix).map(|s| s.to_string())
            }
        });

        let untracked = index_status == '?' && worktree_status == '?';
        let conflicted = matches!(
            (index_status, worktree_status),
            ('U', _) | (_, 'U') | ('A', 'A') | ('D', 'D')
        );
        let staged = !untracked && !conflicted && index_status != ' ';
        let unstaged = !untracked && (conflicted || worktree_status != ' ');

        entries.push(GitStatusEntry {
            path: rel_path,
            orig_path,
            index_status,
            worktree_status,
            staged,
            unstaged,
            untracked,
            conflicted,
        });
    }

    (branch, ahead, behind, entries)
}

fn format_untracked_unified_patch(rel_path: &str, content: &str) -> String {
    let normalized = content.replace("\r\n", "\n");
    let lines: Vec<&str> = if normalized.is_empty() {
        Vec::new()
    } else {
        normalized.split('\n').collect()
    };
    let line_count = lines.len();
    let mut out = format!(
        "diff --git a/{rel_path} b/{rel_path}\nnew file mode 100644\n--- /dev/null\n+++ b/{rel_path}\n@@ -0,0 +1,{line_count} @@\n"
    );
    for line in lines {
        out.push('+');
        out.push_str(line);
        out.push('\n');
    }
    out
}

struct RepoContext {
    repo_root: PathBuf,
    repo_prefix: String,
    has_head: bool,
}

fn inspect_repo_context(canonical_root: &Path) -> Result<Option<RepoContext>, String> {
    let top_out = run_git_bytes(canonical_root, &["rev-parse", "--show-toplevel"])?;
    if !top_out.status.success() {
        let stderr = String::from_utf8_lossy(&top_out.stderr).to_lowercase();
        if stderr.contains("not a git repository") {
            return Ok(None);
        }
        return Err(
            String::from_utf8_lossy(&top_out.stderr)
                .trim()
                .to_string(),
        );
    }

    let raw_top = String::from_utf8_lossy(&top_out.stdout).trim().to_string();
    let repo_root = fs::canonicalize(Path::new(&raw_top)).unwrap_or_else(|_| PathBuf::from(raw_top));

    let prefix_out = run_git_bytes(canonical_root, &["rev-parse", "--show-prefix"])?;
    let repo_prefix = if prefix_out.status.success() {
        String::from_utf8_lossy(&prefix_out.stdout)
            .trim()
            .replace('\\', "/")
    } else {
        String::new()
    };

    let head_out = run_git_bytes(canonical_root, &["rev-parse", "--verify", "HEAD"])?;
    let has_head = head_out.status.success();

    Ok(Some(RepoContext {
        repo_root,
        repo_prefix,
        has_head,
    }))
}

fn require_repo_context(canonical_root: &Path) -> Result<RepoContext, String> {
    inspect_repo_context(canonical_root)?
        .ok_or_else(|| "Current project folder is not inside a Git repository.".to_string())
}

fn read_git_object_bytes(
    canonical_root: &Path,
    spec: &str,
) -> Result<Option<Vec<u8>>, String> {
    let output = run_git_bytes(canonical_root, &["show", spec])?;
    if output.status.success() {
        return Ok(Some(output.stdout));
    }
    let stderr = String::from_utf8_lossy(&output.stderr).to_lowercase();
    if stderr.contains("does not exist")
        || stderr.contains("exists on disk, but not in")
        || stderr.contains("invalid object name")
        || stderr.contains("path '")
    {
        return Ok(None);
    }
    Err(String::from_utf8_lossy(&output.stderr).trim().to_string())
}

pub fn run_git_status_in_root(canonical_root: &Path) -> GitStatusSnapshot {
    let ctx = match inspect_repo_context(canonical_root) {
        Ok(Some(ctx)) => ctx,
        Ok(None) => {
            return GitStatusSnapshot {
                available: true,
                is_repo: false,
                repo_root: None,
                branch: String::new(),
                ahead: 0,
                behind: 0,
                has_head: false,
                entries: Vec::new(),
                error: None,
            };
        }
        Err(err) => {
            let git_missing = err.contains("was not found on PATH");
            return GitStatusSnapshot {
                available: !git_missing,
                is_repo: false,
                repo_root: None,
                branch: String::new(),
                ahead: 0,
                behind: 0,
                has_head: false,
                entries: Vec::new(),
                error: Some(err),
            };
        }
    };

    let output = match run_git_bytes(
        canonical_root,
        &["status", "--porcelain=v1", "-b", "-z", "-uall", "--", "."],
    ) {
        Ok(out) => out,
        Err(err) => {
            return GitStatusSnapshot {
                available: false,
                is_repo: true,
                repo_root: Some(crate::fs_commands::to_display_path(&ctx.repo_root)),
                branch: String::new(),
                ahead: 0,
                behind: 0,
                has_head: ctx.has_head,
                entries: Vec::new(),
                error: Some(err),
            };
        }
    };

    if !output.status.success() {
        return GitStatusSnapshot {
            available: true,
            is_repo: true,
            repo_root: Some(crate::fs_commands::to_display_path(&ctx.repo_root)),
            branch: String::new(),
            ahead: 0,
            behind: 0,
            has_head: ctx.has_head,
            entries: Vec::new(),
            error: Some(
                String::from_utf8_lossy(&output.stderr)
                    .trim()
                    .to_string(),
            ),
        };
    }

    let (branch, ahead, behind, entries) = parse_porcelain_z_status(&output.stdout, &ctx.repo_prefix);
    GitStatusSnapshot {
        available: true,
        is_repo: true,
        repo_root: Some(crate::fs_commands::to_display_path(&ctx.repo_root)),
        branch,
        ahead,
        behind,
        has_head: ctx.has_head,
        entries,
        error: None,
    }
}

pub fn run_git_diff_in_root(
    canonical_root: &Path,
    raw_path: &str,
    staged: bool,
) -> Result<GitDiffPayload, String> {
    let ctx = require_repo_context(canonical_root)?;
    let rel_path = validate_git_relative_path(canonical_root, raw_path)?;
    let repo_rel = format!("{}{}", ctx.repo_prefix, rel_path);

    let (orig_bytes, mod_bytes, raw_patch, orig_label, mod_label) = if staged {
        let head_bytes = if ctx.has_head {
            read_git_object_bytes(canonical_root, &format!("HEAD:{repo_rel}"))?.unwrap_or_default()
        } else {
            Vec::new()
        };
        let index_bytes =
            read_git_object_bytes(canonical_root, &format!(":{repo_rel}"))?.unwrap_or_default();

        let patch_out = run_git_bytes(
            canonical_root,
            &["diff", "--cached", "--no-color", "--unified=3", "--", &rel_path],
        )?;
        if !patch_out.status.success() {
            return Err(String::from_utf8_lossy(&patch_out.stderr).trim().to_string());
        }
        let patch_text = String::from_utf8_lossy(&patch_out.stdout).into_owned();
        (
            head_bytes,
            index_bytes,
            patch_text,
            "HEAD".to_string(),
            "Staged Index".to_string(),
        )
    } else {
        let index_bytes = read_git_object_bytes(canonical_root, &format!(":{repo_rel}"))?;
        let fs_target = canonical_root.join(Path::new(&rel_path));
        let disk_bytes = if fs_target.exists() {
            fs::read(&fs_target)
                .map_err(|e| format!("Failed reading working tree file '{rel_path}': {e}"))?
        } else {
            Vec::new()
        };

        match index_bytes {
            Some(idx_bytes) => {
                let patch_out = run_git_bytes(
                    canonical_root,
                    &["diff", "--no-color", "--unified=3", "--", &rel_path],
                )?;
                if !patch_out.status.success() {
                    return Err(String::from_utf8_lossy(&patch_out.stderr).trim().to_string());
                }
                let patch_text = String::from_utf8_lossy(&patch_out.stdout).into_owned();
                (
                    idx_bytes,
                    disk_bytes,
                    patch_text,
                    "Staged Index".to_string(),
                    "Working Tree".to_string(),
                )
            }
            None => {
                // Untracked working-tree file: generate synthetic unified patch safely without shell/no-index quirks.
                let is_bin = is_probably_binary(&disk_bytes);
                let patch_text = if is_bin {
                    format!("diff --git a/{rel_path} b/{rel_path}\nBinary file untracked ({} bytes).\n", disk_bytes.len())
                } else {
                    let (decoded, _) = decode_capped_utf8(&disk_bytes, MAX_DIFF_CONTENT_BYTES);
                    format_untracked_unified_patch(&rel_path, &decoded)
                };
                (
                    Vec::new(),
                    disk_bytes,
                    patch_text,
                    "New File".to_string(),
                    "Working Tree".to_string(),
                )
            }
        }
    };

    let is_binary = is_probably_binary(&orig_bytes) || is_probably_binary(&mod_bytes);
    if is_binary {
        return Ok(GitDiffPayload {
            path: rel_path,
            staged,
            original_label: orig_label,
            modified_label: mod_label,
            original_content: String::new(),
            modified_content: String::new(),
            unified_patch: "[Binary file diff omitted]".to_string(),
            is_binary: true,
            truncated: false,
        });
    }

    let (original_content, orig_trunc) = decode_capped_utf8(&orig_bytes, MAX_DIFF_CONTENT_BYTES);
    let (modified_content, mod_trunc) = decode_capped_utf8(&mod_bytes, MAX_DIFF_CONTENT_BYTES);
    let (unified_patch, patch_trunc) = cap_patch_text(&raw_patch);

    Ok(GitDiffPayload {
        path: rel_path,
        staged,
        original_label: orig_label,
        modified_label: mod_label,
        original_content,
        modified_content,
        unified_patch,
        is_binary: false,
        truncated: orig_trunc || mod_trunc || patch_trunc,
    })
}

pub fn run_git_stage_in_root(canonical_root: &Path, raw_paths: &[String]) -> Result<(), String> {
    require_repo_context(canonical_root)?;
    if raw_paths.is_empty() {
        return Err("Select at least one path to stage.".to_string());
    }

    let mut validated = Vec::with_capacity(raw_paths.len());
    for raw in raw_paths {
        validated.push(validate_git_relative_path(canonical_root, raw)?);
    }

    let mut args = vec!["add".to_string(), "-A".to_string(), "--".to_string()];
    args.extend(validated);
    let arg_refs: Vec<&str> = args.iter().map(|s| s.as_str()).collect();

    let output = run_git_bytes(canonical_root, &arg_refs)?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if stderr.is_empty() {
            "Git stage operation failed.".to_string()
        } else {
            stderr
        });
    }
    Ok(())
}

pub fn run_git_unstage_in_root(canonical_root: &Path, raw_paths: &[String]) -> Result<(), String> {
    let ctx = require_repo_context(canonical_root)?;
    if raw_paths.is_empty() {
        return Err("Select at least one path to unstage.".to_string());
    }

    let mut validated = Vec::with_capacity(raw_paths.len());
    for raw in raw_paths {
        validated.push(validate_git_relative_path(canonical_root, raw)?);
    }

    let mut args = if ctx.has_head {
        vec![
            "reset".to_string(),
            "-q".to_string(),
            "HEAD".to_string(),
            "--".to_string(),
        ]
    } else {
        vec![
            "rm".to_string(),
            "--cached".to_string(),
            "-q".to_string(),
            "--".to_string(),
        ]
    };
    args.extend(validated);
    let arg_refs: Vec<&str> = args.iter().map(|s| s.as_str()).collect();

    let output = run_git_bytes(canonical_root, &arg_refs)?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if stderr.is_empty() {
            "Git unstage operation failed.".to_string()
        } else {
            stderr
        });
    }
    Ok(())
}

pub fn run_git_commit_in_root(canonical_root: &Path, message: &str) -> Result<GitCommitResult, String> {
    require_repo_context(canonical_root)?;

    let trimmed = message.trim();
    if trimmed.is_empty() {
        return Err("Commit message cannot be empty.".to_string());
    }
    if trimmed.contains('\0') {
        return Err("Commit message contains disallowed NUL bytes.".to_string());
    }
    if trimmed.chars().count() > MAX_COMMIT_MESSAGE_CHARS {
        return Err(format!(
            "Commit message exceeds {MAX_COMMIT_MESSAGE_CHARS} characters."
        ));
    }

    let cached_check = run_git_bytes(canonical_root, &["diff", "--cached", "--quiet"])?;
    if cached_check.status.code() == Some(0) {
        return Err("No staged changes to commit.".to_string());
    }

    let mut cmd = build_git_command(canonical_root, &["commit", "--file=-"]);
    cmd.stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Failed starting 'git commit': {e}"))?;
    if let Some(mut stdin) = child.stdin.take() {
        stdin
            .write_all(trimmed.as_bytes())
            .map_err(|e| format!("Failed writing commit message to Git: {e}"))?;
    }

    let output = child
        .wait_with_output()
        .map_err(|e| format!("Failed waiting for 'git commit': {e}"))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        let combined = if !stderr.is_empty() { stderr } else { stdout };
        return Err(if combined.is_empty() {
            "Git commit failed.".to_string()
        } else {
            combined
        });
    }

    let snapshot = run_git_status_in_root(canonical_root);
    let summary = String::from_utf8_lossy(&output.stdout)
        .lines()
        .next()
        .unwrap_or("Committed staged changes.")
        .trim()
        .to_string();

    Ok(GitCommitResult {
        branch: snapshot.branch,
        summary,
    })
}

fn active_workspace_root(session: &State<'_, WorkspaceSessionState>) -> Result<PathBuf, String> {
    let guard = session
        .0
        .lock()
        .map_err(|_| "Workspace session lock poisoned.".to_string())?;
    guard
        .as_ref()
        .cloned()
        .ok_or_else(|| "No active project folder is open.".to_string())
}

#[tauri::command]
pub async fn git_get_status(
    session: State<'_, WorkspaceSessionState>,
) -> Result<GitStatusSnapshot, String> {
    let root = active_workspace_root(&session)?;
    tauri::async_runtime::spawn_blocking(move || run_git_status_in_root(&root))
        .await
        .map_err(|e| format!("Git status task failed: {e}"))
}

#[tauri::command]
pub async fn git_get_diff(
    path: String,
    staged: bool,
    session: State<'_, WorkspaceSessionState>,
) -> Result<GitDiffPayload, String> {
    let root = active_workspace_root(&session)?;
    tauri::async_runtime::spawn_blocking(move || run_git_diff_in_root(&root, &path, staged))
        .await
        .map_err(|e| format!("Git diff task failed: {e}"))?
}

#[tauri::command]
pub async fn git_stage_paths(
    paths: Vec<String>,
    session: State<'_, WorkspaceSessionState>,
) -> Result<(), String> {
    let root = active_workspace_root(&session)?;
    tauri::async_runtime::spawn_blocking(move || run_git_stage_in_root(&root, &paths))
        .await
        .map_err(|e| format!("Git stage task failed: {e}"))?
}

#[tauri::command]
pub async fn git_unstage_paths(
    paths: Vec<String>,
    session: State<'_, WorkspaceSessionState>,
) -> Result<(), String> {
    let root = active_workspace_root(&session)?;
    tauri::async_runtime::spawn_blocking(move || run_git_unstage_in_root(&root, &paths))
        .await
        .map_err(|e| format!("Git unstage task failed: {e}"))?
}

#[tauri::command]
pub async fn git_commit(
    message: String,
    session: State<'_, WorkspaceSessionState>,
) -> Result<GitCommitResult, String> {
    let root = active_workspace_root(&session)?;
    tauri::async_runtime::spawn_blocking(move || run_git_commit_in_root(&root, &message))
        .await
        .map_err(|e| format!("Git commit task failed: {e}"))?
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
        let dir = std::env::temp_dir().join(format!("torqcode_git_test_{name}_{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn init_temp_git_repo(dir: &Path) {
        let init = run_git_bytes(dir, &["init"]).unwrap();
        assert!(init.status.success());
        let name = run_git_bytes(dir, &["config", "user.name", "Torqcode Test"]).unwrap();
        assert!(name.status.success());
        let email =
            run_git_bytes(dir, &["config", "user.email", "test@torqcode.local"]).unwrap();
        assert!(email.status.success());
    }

    #[test]
    fn parses_porcelain_z_status_and_branch_headers() {
        let (b1, a1, bh1) = parse_branch_header("main...origin/main [ahead 2, behind 1]");
        assert_eq!(b1, "main");
        assert_eq!(a1, 2);
        assert_eq!(bh1, 1);

        let (b2, a2, bh2) = parse_branch_header("No commits yet on feat/demo");
        assert_eq!(b2, "feat/demo");
        assert_eq!(a2, 0);
        assert_eq!(bh2, 0);

        let raw = b"## feat/0.5...origin/feat/0.5 [ahead 1]\0M  src/App.tsx\0 M README.md\0R  src/new name.ts\0src/old name.ts\0?? untracked.txt\0";
        let (branch, ahead, behind, entries) = parse_porcelain_z_status(raw, "");
        assert_eq!(branch, "feat/0.5");
        assert_eq!(ahead, 1);
        assert_eq!(behind, 0);
        assert_eq!(entries.len(), 4);
        assert!(entries[0].staged && !entries[0].unstaged);
        assert!(!entries[1].staged && entries[1].unstaged);
        assert_eq!(entries[2].path, "src/new name.ts");
        assert_eq!(entries[2].orig_path.as_deref(), Some("src/old name.ts"));
        assert!(entries[3].untracked && !entries[3].staged);
    }

    #[test]
    fn validates_relative_paths_and_rejects_traversal_and_flags() {
        let root_dir = make_temp_dir("paths");
        let canonical = fs::canonicalize(&root_dir).unwrap();
        fs::create_dir_all(root_dir.join("src")).unwrap();
        fs::write(root_dir.join("src").join("ok.ts"), "1").unwrap();

        assert_eq!(
            validate_git_relative_path(&canonical, "src\\ok.ts").unwrap(),
            "src/ok.ts"
        );
        assert!(validate_git_relative_path(&canonical, "").is_err());
        assert!(validate_git_relative_path(&canonical, "-u").is_err());
        assert!(validate_git_relative_path(&canonical, "../outside.txt").is_err());
        assert!(validate_git_relative_path(&canonical, "src/../.git/config").is_err());
        assert!(validate_git_relative_path(&canonical, ".git/HEAD").is_err());
        assert!(validate_git_relative_path(&canonical, "C:\\Windows\\win.ini").is_err());
        assert!(validate_git_relative_path(&canonical, "/etc/passwd").is_err());

        let _ = fs::remove_dir_all(&root_dir);
    }

    #[test]
    fn supports_status_diff_stage_unstage_commit_and_error_guards() {
        let non_repo = make_temp_dir("nonrepo");
        let non_repo_canon = fs::canonicalize(&non_repo).unwrap();
        let non_repo_status = run_git_status_in_root(&non_repo_canon);
        assert!(non_repo_status.available);
        assert!(!non_repo_status.is_repo);
        let _ = fs::remove_dir_all(&non_repo);

        let repo_dir = make_temp_dir("workflow");
        init_temp_git_repo(&repo_dir);
        let canonical = fs::canonicalize(&repo_dir).unwrap();

        fs::create_dir_all(repo_dir.join("src")).unwrap();
        fs::write(repo_dir.join("src/hello.ts"), "export const v = 1;\n").unwrap();

        // Untracked diff works cleanly on unborn repo
        let untracked_diff = run_git_diff_in_root(&canonical, "src/hello.ts", false).unwrap();
        assert!(untracked_diff.unified_patch.contains("+export const v = 1;"));
        assert_eq!(untracked_diff.modified_content, "export const v = 1;\n");

        // Commit fails without staged changes or empty message
        assert!(run_git_commit_in_root(&canonical, "   ").is_err());
        assert!(run_git_commit_in_root(&canonical, "Initial commit")
            .unwrap_err()
            .contains("No staged changes"));

        // Stage and unstage work before initial HEAD exists
        run_git_stage_in_root(&canonical, &["src/hello.ts".to_string()]).unwrap();
        let staged_status = run_git_status_in_root(&canonical);
        assert!(staged_status.entries[0].staged);

        run_git_unstage_in_root(&canonical, &["src/hello.ts".to_string()]).unwrap();
        let unstaged_status = run_git_status_in_root(&canonical);
        assert!(unstaged_status.entries[0].untracked);

        // Stage again and commit
        run_git_stage_in_root(&canonical, &["src/hello.ts".to_string()]).unwrap();
        let commit_res = run_git_commit_in_root(&canonical, "feat: initial hello").unwrap();
        assert!(!commit_res.summary.is_empty());

        // Modify file and inspect working tree & staged diffs
        fs::write(repo_dir.join("src/hello.ts"), "export const v = 2;\n").unwrap();
        let wt_diff = run_git_diff_in_root(&canonical, "src/hello.ts", false).unwrap();
        assert_eq!(wt_diff.original_content, "export const v = 1;\n");
        assert_eq!(wt_diff.modified_content, "export const v = 2;\n");
        assert!(wt_diff.unified_patch.contains("-export const v = 1;"));
        assert!(wt_diff.unified_patch.contains("+export const v = 2;"));

        run_git_stage_in_root(&canonical, &["src/hello.ts".to_string()]).unwrap();
        let idx_diff = run_git_diff_in_root(&canonical, "src/hello.ts", true).unwrap();
        assert_eq!(idx_diff.original_content, "export const v = 1;\n");
        assert_eq!(idx_diff.modified_content, "export const v = 2;\n");

        // Post-HEAD unstage returns change to working tree
        run_git_unstage_in_root(&canonical, &["src/hello.ts".to_string()]).unwrap();
        let after_reset = run_git_status_in_root(&canonical);
        assert!(!after_reset.entries[0].staged && after_reset.entries[0].unstaged);

        let _ = fs::remove_dir_all(&repo_dir);
    }
}
