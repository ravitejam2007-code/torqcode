use crate::fs_commands::{to_display_path, WorkspaceSessionState};
use crate::logger::DiagnosticLogger;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::State;

const MAX_EDIT_FILE_BYTES: usize = 5 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AiEditPreviewTarget {
    pub relative_path: String,
    pub absolute_path: String,
    pub exists: bool,
    pub current_content: String,
    pub current_hash: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AiApplyEditResult {
    pub relative_path: String,
    pub absolute_path: String,
    pub existed_before: bool,
    pub before_hash: Option<String>,
    pub after_hash: String,
    pub bytes_written: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AiUndoEditResult {
    pub relative_path: String,
    pub absolute_path: String,
    pub restored_existed: bool,
}

pub fn sha256_hex(data: &[u8]) -> String {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4,
        0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe,
        0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f,
        0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7,
        0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc,
        0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
        0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116,
        0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
        0xc67178f2,
    ];

    let mut state: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab,
        0x5be0cd19,
    ];

    let bit_len = (data.len() as u64) * 8;
    let mut padded = data.to_vec();
    padded.push(0x80);
    while (padded.len() % 64) != 56 {
        padded.push(0);
    }
    padded.extend_from_slice(&bit_len.to_be_bytes());

    for chunk in padded.as_chunks::<64>().0 {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                chunk[i * 4],
                chunk[i * 4 + 1],
                chunk[i * 4 + 2],
                chunk[i * 4 + 3],
            ]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }

        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut h] = state;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let temp1 = h
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let temp2 = s0.wrapping_add(maj);

            h = g;
            g = f;
            f = e;
            e = d.wrapping_add(temp1);
            d = c;
            c = b;
            b = a;
            a = temp1.wrapping_add(temp2);
        }

        state[0] = state[0].wrapping_add(a);
        state[1] = state[1].wrapping_add(b);
        state[2] = state[2].wrapping_add(c);
        state[3] = state[3].wrapping_add(d);
        state[4] = state[4].wrapping_add(e);
        state[5] = state[5].wrapping_add(f);
        state[6] = state[6].wrapping_add(g);
        state[7] = state[7].wrapping_add(h);
    }

    let mut out = String::with_capacity(64);
    for word in state {
        out.push_str(&format!("{word:08x}"));
    }
    out
}

pub fn validate_ai_edit_relative_path(
    canonical_root: &Path,
    raw_path: &str,
) -> Result<(String, PathBuf), String> {
    if raw_path.trim().is_empty() {
        return Err("Target file path cannot be empty.".to_string());
    }
    if raw_path.contains('\0')
        || raw_path.contains('\r')
        || raw_path.contains('\n')
        || raw_path.chars().any(|ch| ch.is_control())
    {
        return Err("Target file path contains disallowed control characters.".to_string());
    }

    let bytes = raw_path.as_bytes();
    if bytes.len() >= 2 && bytes[1] == b':' {
        return Err("Absolute drive paths are not allowed. Use a workspace-relative path.".to_string());
    }
    if raw_path.starts_with('/') || raw_path.starts_with('\\') {
        return Err("Rooted paths are not allowed. Use a workspace-relative path.".to_string());
    }

    let normalized = raw_path.trim().replace('\\', "/");
    let mut segments = Vec::new();
    for seg in normalized.split('/') {
        if seg.is_empty() || seg == "." || seg == ".." {
            return Err(format!("Invalid relative path segment in '{raw_path}'."));
        }
        if seg.eq_ignore_ascii_case(".git") {
            return Err("Refusing to modify .git metadata files.".to_string());
        }
        if seg
            .chars()
            .any(|ch| matches!(ch, '<' | '>' | ':' | '"' | '|' | '?' | '*'))
        {
            return Err(format!("Path contains unsupported filename characters: '{seg}'."));
        }
        if seg.ends_with('.') || seg.ends_with(' ') {
            return Err(format!(
                "Path segment '{seg}' cannot end with a dot or space."
            ));
        }
        segments.push(seg);
    }

    if segments.is_empty() {
        return Err("Target file path cannot be empty.".to_string());
    }

    let mut joined = canonical_root.to_path_buf();
    for seg in &segments {
        joined.push(seg);
        if let Ok(meta) = fs::symlink_metadata(&joined) {
            if meta.file_type().is_symlink() {
                let canon = fs::canonicalize(&joined).map_err(|e| {
                    format!("Failed resolving symlink '{}': {e}", joined.display())
                })?;
                if !canon.starts_with(canonical_root) {
                    return Err(format!(
                        "Access denied: symlink '{}' escapes the active workspace.",
                        segments.join("/")
                    ));
                }
            }
        }
    }

    if fs::symlink_metadata(&joined).is_ok() {
        let canonical_target = fs::canonicalize(&joined)
            .map_err(|e| format!("Failed resolving workspace target '{}': {e}", segments.join("/")))?;
        if !canonical_target.starts_with(canonical_root) {
            return Err("Access denied: target path resolves outside the active workspace.".to_string());
        }
        return Ok((segments.join("/"), canonical_target));
    }

    let mut cursor = joined.parent();
    while let Some(ancestor) = cursor {
        if fs::symlink_metadata(ancestor).is_ok() {
            let canonical_ancestor = fs::canonicalize(ancestor)
                .map_err(|e| format!("Failed resolving workspace ancestor: {e}"))?;
            if !canonical_ancestor.starts_with(canonical_root) {
                return Err(
                    "Access denied: target parent directory resolves outside the active workspace."
                        .to_string(),
                );
            }
            break;
        }
        cursor = ancestor.parent();
    }

    Ok((segments.join("/"), joined))
}

fn read_verified_utf8_file(path: &Path) -> Result<Vec<u8>, String> {
    let meta = fs::metadata(path).map_err(|e| format!("Failed inspecting file: {e}"))?;
    if !meta.is_file() {
        return Err("Target path is not a regular editable file.".to_string());
    }
    if meta.len() as usize > MAX_EDIT_FILE_BYTES {
        return Err("Target file exceeds the 5 MB editor limit.".to_string());
    }
    let bytes = fs::read(path).map_err(|e| format!("Failed reading target file: {e}"))?;
    let sample_len = bytes.len().min(8192);
    if bytes[..sample_len].contains(&0) {
        return Err("Cannot preview or apply AI text edits to a binary file.".to_string());
    }
    String::from_utf8(bytes.clone())
        .map_err(|_| "Cannot preview or apply AI edits to non-UTF-8 files.".to_string())?;
    Ok(bytes)
}

pub fn preview_ai_edit_target_in_root(
    canonical_root: &Path,
    raw_path: &str,
) -> Result<AiEditPreviewTarget, String> {
    let (rel_path, resolved) = validate_ai_edit_relative_path(canonical_root, raw_path)?;
    if fs::symlink_metadata(&resolved).is_ok() {
        let bytes = read_verified_utf8_file(&resolved)?;
        let current_hash = sha256_hex(&bytes);
        let current_content = String::from_utf8(bytes)
            .map_err(|_| "Target file is not valid UTF-8.".to_string())?;
        return Ok(AiEditPreviewTarget {
            relative_path: rel_path,
            absolute_path: to_display_path(&resolved),
            exists: true,
            current_content,
            current_hash: Some(current_hash),
        });
    }

    let display_abs = {
        let mut out = to_display_path(canonical_root);
        out = out.trim_end_matches(&['\\', '/'][..]).to_string();
        let sep = if cfg!(windows) { "\\" } else { "/" };
        format!("{out}{sep}{}", rel_path.replace('/', sep))
    };

    Ok(AiEditPreviewTarget {
        relative_path: rel_path,
        absolute_path: display_abs,
        exists: false,
        current_content: String::new(),
        current_hash: None,
    })
}

pub fn apply_ai_edit_in_root(
    canonical_root: &Path,
    raw_path: &str,
    expected_before_hash: Option<&str>,
    existed_before: bool,
    new_content: &str,
) -> Result<AiApplyEditResult, String> {
    if new_content.len() > MAX_EDIT_FILE_BYTES {
        return Err("Proposed content exceeds the 5 MB file limit.".to_string());
    }

    let (rel_path, target_path) = validate_ai_edit_relative_path(canonical_root, raw_path)?;
    let exists_now = fs::symlink_metadata(&target_path).is_ok();

    let before_hash = if existed_before {
        if !exists_now {
            return Err(format!(
                "Apply blocked (conflict): '{rel_path}' no longer exists on disk since preview."
            ));
        }
        let current_bytes = read_verified_utf8_file(&target_path)?;
        let actual_hash = sha256_hex(&current_bytes);
        if expected_before_hash != Some(actual_hash.as_str()) {
            return Err(format!(
                "Apply blocked (conflict): '{rel_path}' changed on disk after the preview was generated. Refresh preview before applying."
            ));
        }
        Some(actual_hash)
    } else {
        if exists_now {
            return Err(format!(
                "Apply blocked (conflict): '{rel_path}' already exists on disk since preview."
            ));
        }
        if let Some(parent) = target_path.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Failed creating parent directories: {e}"))?;
            let canon_parent = fs::canonicalize(parent)
                .map_err(|e| format!("Failed verifying created parent directory: {e}"))?;
            if !canon_parent.starts_with(canonical_root) {
                return Err("Access denied: created parent escaped workspace root.".to_string());
            }
        }
        None
    };

    fs::write(&target_path, new_content.as_bytes())
        .map_err(|e| format!("Failed writing AI edit to '{rel_path}': {e}"))?;

    let (_, canonical_written) = validate_ai_edit_relative_path(canonical_root, &rel_path)?;
    let after_hash = sha256_hex(new_content.as_bytes());

    Ok(AiApplyEditResult {
        relative_path: rel_path,
        absolute_path: to_display_path(&canonical_written),
        existed_before,
        before_hash,
        after_hash,
        bytes_written: new_content.len(),
    })
}

pub fn undo_ai_edit_in_root(
    canonical_root: &Path,
    raw_path: &str,
    expected_current_hash: &str,
    restore_existed: bool,
    restore_content: Option<&str>,
) -> Result<AiUndoEditResult, String> {
    let (rel_path, target_path) = validate_ai_edit_relative_path(canonical_root, raw_path)?;
    if fs::symlink_metadata(&target_path).is_err() {
        return Err(format!(
            "Undo blocked (conflict): '{rel_path}' no longer exists on disk."
        ));
    }

    let current_bytes = read_verified_utf8_file(&target_path)?;
    let current_hash = sha256_hex(&current_bytes);
    if current_hash != expected_current_hash {
        return Err(format!(
            "Undo blocked (conflict): '{rel_path}' has changed since the AI edit was applied, so reverting automatically could overwrite your changes."
        ));
    }

    if restore_existed {
        let prev_text = restore_content.ok_or_else(|| {
            format!("Undo unavailable: original contents before AI edit were not retained for '{rel_path}'.")
        })?;
        fs::write(&target_path, prev_text.as_bytes())
            .map_err(|e| format!("Failed restoring '{rel_path}': {e}"))?;
    } else {
        fs::remove_file(&target_path)
            .map_err(|e| format!("Failed removing AI-created file '{rel_path}': {e}"))?;
    }

    Ok(AiUndoEditResult {
        relative_path: rel_path,
        absolute_path: to_display_path(&target_path),
        restored_existed: restore_existed,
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
pub fn ai_preview_file_target(
    relative_path: String,
    session: State<'_, WorkspaceSessionState>,
) -> Result<AiEditPreviewTarget, String> {
    let root = active_workspace_root(&session)?;
    preview_ai_edit_target_in_root(&root, &relative_path)
}

#[tauri::command]
pub fn ai_apply_file_edit(
    relative_path: String,
    expected_before_hash: Option<String>,
    existed_before: bool,
    new_content: String,
    session: State<'_, WorkspaceSessionState>,
    logger: State<'_, DiagnosticLogger>,
) -> Result<AiApplyEditResult, String> {
    let root = active_workspace_root(&session)?;
    let res = apply_ai_edit_in_root(
        &root,
        &relative_path,
        expected_before_hash.as_deref(),
        existed_before,
        &new_content,
    )?;
    logger.log(
        "INFO",
        &format!("Applied approved AI edit to '{}'", res.relative_path),
    );
    Ok(res)
}

#[tauri::command]
pub fn ai_undo_file_edit(
    relative_path: String,
    expected_current_hash: String,
    restore_existed: bool,
    restore_content: Option<String>,
    session: State<'_, WorkspaceSessionState>,
    logger: State<'_, DiagnosticLogger>,
) -> Result<AiUndoEditResult, String> {
    let root = active_workspace_root(&session)?;
    let res = undo_ai_edit_in_root(
        &root,
        &relative_path,
        &expected_current_hash,
        restore_existed,
        restore_content.as_deref(),
    )?;
    logger.log(
        "INFO",
        &format!("Reverted AI edit in '{}'", res.relative_path),
    );
    Ok(res)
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
        let dir = std::env::temp_dir().join(format!("torqcode_ai_edits_test_{name}_{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn sha256_matches_standard_nist_vector() {
        assert_eq!(
            sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        assert_eq!(
            sha256_hex(b""),
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );
    }

    #[test]
    fn rejects_traversal_absolute_git_and_control_paths() {
        let dir = make_temp_dir("paths");
        let canonical = fs::canonicalize(&dir).unwrap();

        assert!(validate_ai_edit_relative_path(&canonical, "").is_err());
        assert!(validate_ai_edit_relative_path(&canonical, "../escape.ts").is_err());
        assert!(validate_ai_edit_relative_path(&canonical, "src/../../escape.ts").is_err());
        assert!(validate_ai_edit_relative_path(&canonical, ".git/config").is_err());
        assert!(validate_ai_edit_relative_path(&canonical, "src/.git/hooks").is_err());
        assert!(validate_ai_edit_relative_path(&canonical, "C:\\temp\\a.ts").is_err());
        assert!(validate_ai_edit_relative_path(&canonical, "/etc/passwd").is_err());
        assert!(validate_ai_edit_relative_path(&canonical, "src/bad\0.ts").is_err());

        let (rel, _) = validate_ai_edit_relative_path(&canonical, "src\\app.ts").unwrap();
        assert_eq!(rel, "src/app.ts");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn enforces_preview_conflict_apply_and_safe_undo() {
        let dir = make_temp_dir("undo");
        let canonical = fs::canonicalize(&dir).unwrap();
        fs::create_dir_all(dir.join("src")).unwrap();
        fs::write(dir.join("src").join("mod.ts"), "const x = 1;\n").unwrap();

        // Preview existing file
        let preview = preview_ai_edit_target_in_root(&canonical, "src/mod.ts").unwrap();
        assert!(preview.exists);
        assert_eq!(preview.current_content, "const x = 1;\n");

        // Conflict check during apply if file changed between preview and apply
        assert!(apply_ai_edit_in_root(
            &canonical,
            "src/mod.ts",
            Some("0000"),
            true,
            "const x = 2;\n",
        )
        .unwrap_err()
        .contains("conflict"));

        // Approved apply succeeds
        let applied = apply_ai_edit_in_root(
            &canonical,
            "src/mod.ts",
            preview.current_hash.as_deref(),
            true,
            "const x = 2;\n",
        )
        .unwrap();
        assert_eq!(
            fs::read_to_string(dir.join("src").join("mod.ts")).unwrap(),
            "const x = 2;\n"
        );

        // User edits file after AI apply -> undo MUST refuse without overwriting!
        fs::write(dir.join("src").join("mod.ts"), "const x = 999;\n").unwrap();
        let conflict_err = undo_ai_edit_in_root(
            &canonical,
            "src/mod.ts",
            &applied.after_hash,
            true,
            Some(&preview.current_content),
        )
        .unwrap_err();
        assert!(conflict_err.contains("Undo blocked (conflict)"));
        assert_eq!(
            fs::read_to_string(dir.join("src").join("mod.ts")).unwrap(),
            "const x = 999;\n"
        );

        // When disk contents match AI output, undo restores exact original content!
        fs::write(dir.join("src").join("mod.ts"), "const x = 2;\n").unwrap();
        undo_ai_edit_in_root(
            &canonical,
            "src/mod.ts",
            &applied.after_hash,
            true,
            Some(&preview.current_content),
        )
        .unwrap();
        assert_eq!(
            fs::read_to_string(dir.join("src").join("mod.ts")).unwrap(),
            "const x = 1;\n"
        );

        // Creating a new file via AI apply and undoing removes it when unmodified
        let new_preview = preview_ai_edit_target_in_root(&canonical, "src/new/created.ts").unwrap();
        assert!(!new_preview.exists);
        let created = apply_ai_edit_in_root(
            &canonical,
            "src/new/created.ts",
            None,
            false,
            "export const created = true;\n",
        )
        .unwrap();
        assert!(dir.join("src/new/created.ts").exists());

        undo_ai_edit_in_root(
            &canonical,
            "src/new/created.ts",
            &created.after_hash,
            false,
            None,
        )
        .unwrap();
        assert!(!dir.join("src/new/created.ts").exists());

        let _ = fs::remove_dir_all(&dir);
    }
}
