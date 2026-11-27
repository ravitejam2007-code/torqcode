use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::State;

pub struct DiagnosticLogger {
    log_path: Mutex<Option<PathBuf>>,
}

impl DiagnosticLogger {
    pub fn new() -> Self {
        Self {
            log_path: Mutex::new(None),
        }
    }

    pub fn init(&self, log_dir: PathBuf) {
        if fs::create_dir_all(&log_dir).is_err() {
            return;
        }
        let target = log_dir.join("torqcode.log");
        if let Ok(mut guard) = self.log_path.lock() {
            *guard = Some(target);
        }
    }

    pub fn log(&self, level: &str, message: &str) {
        let normalized_level = match level.to_ascii_uppercase().as_str() {
            "WARN" => "WARN",
            "ERROR" => "ERROR",
            _ => "INFO",
        };
        let sanitized_msg: String = message
            .replace(['\r', '\n'], " ")
            .chars()
            .take(500)
            .collect();
        let timestamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let line = format!("[{timestamp}] [{normalized_level}] {sanitized_msg}\n");

        #[cfg(debug_assertions)]
        eprint!("{line}");

        if let Ok(guard) = self.log_path.lock() {
            if let Some(ref path) = *guard {
                if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(path) {
                    let _ = file.write_all(line.as_bytes());
                }
            }
        }
    }
}

#[tauri::command]
pub fn log_diagnostic(level: String, message: String, logger: State<'_, DiagnosticLogger>) {
    logger.log(&level, &message);
}

#[tauri::command]
pub fn get_recent_logs(logger: State<'_, DiagnosticLogger>) -> Result<Vec<String>, String> {
    let path = {
        let guard = logger
            .log_path
            .lock()
            .map_err(|_| "Logger lock poisoned.".to_string())?;
        guard.clone()
    };

    let Some(log_file) = path else {
        return Ok(Vec::new());
    };
    if !log_file.exists() {
        return Ok(Vec::new());
    }

    let raw = fs::read_to_string(&log_file).map_err(|e| format!("Failed reading log file: {e}"))?;
    let mut lines: Vec<String> = raw.lines().map(|l| l.to_string()).collect();
    if lines.len() > 150 {
        let start = lines.len() - 150;
        lines = lines.split_off(start);
    }
    Ok(lines)
}
