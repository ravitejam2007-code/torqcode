use crate::fs_commands::WorkspaceSessionState;
use crate::logger::DiagnosticLogger;
use crate::settings::load_effective_settings;
use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, State};

const DEFAULT_COLS: u16 = 80;
const DEFAULT_ROWS: u16 = 24;
const MIN_COLS: u16 = 20;
const MAX_COLS: u16 = 400;
const MIN_ROWS: u16 = 5;
const MAX_ROWS: u16 = 160;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TerminalDataPayload {
    pub id: String,
    pub data: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TerminalExitPayload {
    pub id: String,
    pub exit_code: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CreateTerminalResult {
    pub id: String,
    pub shell: String,
}

struct TerminalSession {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    child: Box<dyn Child + Send + Sync>,
    closed: Arc<AtomicBool>,
}

pub struct TerminalManager {
    sessions: Mutex<HashMap<String, TerminalSession>>,
    next_id: Mutex<u64>,
}

impl Default for TerminalManager {
    fn default() -> Self {
        Self {
            sessions: Mutex::new(HashMap::new()),
            next_id: Mutex::new(1),
        }
    }
}

pub fn clamp_pty_size(cols: u16, rows: u16) -> PtySize {
    let safe_cols = if cols == 0 {
        DEFAULT_COLS
    } else {
        cols.clamp(MIN_COLS, MAX_COLS)
    };
    let safe_rows = if rows == 0 {
        DEFAULT_ROWS
    } else {
        rows.clamp(MIN_ROWS, MAX_ROWS)
    };
    PtySize {
        rows: safe_rows,
        cols: safe_cols,
        pixel_width: 0,
        pixel_height: 0,
    }
}

pub fn resolve_shell_program(override_shell: Option<&str>, configured_shell: &str) -> String {
    if let Some(shell) = override_shell.map(str::trim).filter(|s| !s.is_empty()) {
        return shell.to_string();
    }
    let configured = configured_shell.trim();
    if !configured.is_empty() {
        return configured.to_string();
    }
    #[cfg(target_os = "windows")]
    {
        "powershell.exe".to_string()
    }
    #[cfg(not(target_os = "windows"))]
    {
        std::env::var("SHELL").unwrap_or_else(|_| "/bin/sh".to_string())
    }
}

fn decode_utf8_stream(pending: &mut Vec<u8>, chunk: &[u8]) -> String {
    pending.extend_from_slice(chunk);
    let mut output = String::new();

    loop {
        match std::str::from_utf8(pending) {
            Ok(valid) => {
                output.push_str(valid);
                pending.clear();
                break;
            }
            Err(err) => {
                let valid_up_to = err.valid_up_to();
                if valid_up_to > 0 {
                    let valid_str = std::str::from_utf8(&pending[..valid_up_to]).unwrap_or("");
                    output.push_str(valid_str);
                }
                match err.error_len() {
                    Some(invalid_len) => {
                        output.push('\u{FFFD}');
                        pending.drain(..valid_up_to + invalid_len);
                    }
                    None => {
                        pending.drain(..valid_up_to);
                        break;
                    }
                }
            }
        }
    }

    output
}

impl TerminalManager {
    pub fn close_all(&self) {
        if let Ok(mut map) = self.sessions.lock() {
            for (_, mut session) in map.drain() {
                session.closed.store(true, Ordering::Relaxed);
                let _ = session.child.kill();
            }
        }
    }
}

#[tauri::command]
pub fn create_terminal(
    app: AppHandle,
    cols: u16,
    rows: u16,
    shell_override: Option<String>,
    session_state: State<'_, WorkspaceSessionState>,
    terminal_manager: State<'_, TerminalManager>,
    logger: State<'_, DiagnosticLogger>,
) -> Result<CreateTerminalResult, String> {
    let workspace_root = session_state.0.lock().ok().and_then(|g| g.clone());
    let settings = load_effective_settings(&app, workspace_root.as_deref());
    let shell = resolve_shell_program(shell_override.as_deref(), &settings.effective.terminal_shell);

    let pty_system = native_pty_system();
    let size = clamp_pty_size(cols, rows);
    let pair = pty_system
        .openpty(size)
        .map_err(|e| format!("Failed opening PTY: {e}"))?;

    let mut cmd = CommandBuilder::new(&shell);
    if let Some(root) = workspace_root {
        cmd.cwd(root);
    }

    let child = pair.slave.spawn_command(cmd).map_err(|e| {
        logger.log("ERROR", &format!("Failed spawning shell '{shell}': {e}"));
        format!("Failed starting shell '{shell}': {e}")
    })?;
    drop(pair.slave);

    let mut reader = pair
        .master
        .try_clone_reader()
        .map_err(|e| format!("Failed attaching PTY reader: {e}"))?;
    let writer = pair
        .master
        .take_writer()
        .map_err(|e| format!("Failed attaching PTY writer: {e}"))?;

    let id = {
        let mut next = terminal_manager
            .next_id
            .lock()
            .map_err(|_| "Terminal ID lock poisoned.".to_string())?;
        let current = *next;
        *next += 1;
        format!("term-{current}")
    };

    let closed = Arc::new(AtomicBool::new(false));
    let reader_closed = Arc::clone(&closed);
    let reader_app = app.clone();
    let reader_id = id.clone();

    {
        let mut map = terminal_manager
            .sessions
            .lock()
            .map_err(|_| "Terminal session lock poisoned.".to_string())?;
        map.insert(
            id.clone(),
            TerminalSession {
                master: pair.master,
                writer,
                child,
                closed,
            },
        );
    }

    std::thread::spawn(move || {
        let mut buffer = [0u8; 4096];
        let mut pending = Vec::new();
        loop {
            if reader_closed.load(Ordering::Relaxed) {
                break;
            }
            match reader.read(&mut buffer) {
                Ok(0) => break,
                Ok(n) => {
                    let text = decode_utf8_stream(&mut pending, &buffer[..n]);
                    if !text.is_empty() {
                        let _ = reader_app.emit(
                            "terminal://data",
                            TerminalDataPayload {
                                id: reader_id.clone(),
                                data: text,
                            },
                        );
                    }
                }
                Err(_) => break,
            }
        }
        if !pending.is_empty() {
            let tail = String::from_utf8_lossy(&pending).into_owned();
            let _ = reader_app.emit(
                "terminal://data",
                TerminalDataPayload {
                    id: reader_id.clone(),
                    data: tail,
                },
            );
        }
        if !reader_closed.load(Ordering::Relaxed) {
            let _ = reader_app.emit(
                "terminal://exit",
                TerminalExitPayload {
                    id: reader_id,
                    exit_code: None,
                },
            );
        }
    });

    logger.log("INFO", &format!("Started terminal session with {shell}"));
    Ok(CreateTerminalResult { id, shell })
}

#[tauri::command]
pub fn write_terminal(
    id: String,
    data: String,
    terminal_manager: State<'_, TerminalManager>,
) -> Result<(), String> {
    let mut map = terminal_manager
        .sessions
        .lock()
        .map_err(|_| "Terminal session lock poisoned.".to_string())?;
    let session = map
        .get_mut(&id)
        .ok_or_else(|| "Terminal session is closed.".to_string())?;

    session
        .writer
        .write_all(data.as_bytes())
        .map_err(|e| format!("Failed writing to terminal: {e}"))?;
    let _ = session.writer.flush();
    Ok(())
}

#[tauri::command]
pub fn resize_terminal(
    id: String,
    cols: u16,
    rows: u16,
    terminal_manager: State<'_, TerminalManager>,
) -> Result<(), String> {
    let map = terminal_manager
        .sessions
        .lock()
        .map_err(|_| "Terminal session lock poisoned.".to_string())?;
    let session = map
        .get(&id)
        .ok_or_else(|| "Terminal session is closed.".to_string())?;

    session
        .master
        .resize(clamp_pty_size(cols, rows))
        .map_err(|e| format!("Failed resizing terminal: {e}"))?;
    Ok(())
}

#[tauri::command]
pub fn close_terminal(
    id: String,
    terminal_manager: State<'_, TerminalManager>,
    logger: State<'_, DiagnosticLogger>,
) -> Result<(), String> {
    let mut map = terminal_manager
        .sessions
        .lock()
        .map_err(|_| "Terminal session lock poisoned.".to_string())?;
    if let Some(mut session) = map.remove(&id) {
        session.closed.store(true, Ordering::Relaxed);
        let _ = session.child.kill();
        logger.log("INFO", "Closed terminal session");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clamps_pty_dimensions_safely() {
        let zero = clamp_pty_size(0, 0);
        assert_eq!(zero.cols, DEFAULT_COLS);
        assert_eq!(zero.rows, DEFAULT_ROWS);

        let tiny = clamp_pty_size(5, 2);
        assert_eq!(tiny.cols, MIN_COLS);
        assert_eq!(tiny.rows, MIN_ROWS);

        let huge = clamp_pty_size(999, 999);
        assert_eq!(huge.cols, MAX_COLS);
        assert_eq!(huge.rows, MAX_ROWS);
    }

    #[test]
    fn resolves_override_then_configured_then_default_shell() {
        assert_eq!(
            resolve_shell_program(Some("cmd.exe"), "pwsh.exe"),
            "cmd.exe"
        );
        assert_eq!(
            resolve_shell_program(Some("  "), "pwsh.exe"),
            "pwsh.exe"
        );
        assert!(!resolve_shell_program(None, "").is_empty());
    }

    #[test]
    fn decodes_split_utf8_sequences_without_corruption() {
        let mut pending = Vec::new();
        let bytes = "─✓".as_bytes();
        let part1 = decode_utf8_stream(&mut pending, &bytes[..2]);
        let part2 = decode_utf8_stream(&mut pending, &bytes[2..]);
        assert_eq!(format!("{part1}{part2}"), "─✓");
        assert!(pending.is_empty());
    }
}
