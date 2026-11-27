use crate::fs_commands::to_display_path;
use notify::{recommended_watcher, Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

const IGNORED_COMPONENTS: &[&str] = &[".git", "node_modules", "target", ".vite"];
const DEBOUNCE_WINDOW_MS: u64 = 180;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FsChangeEventPayload {
    pub paths: Vec<String>,
    pub kind: String,
}

struct WatcherHandle {
    _watcher: RecommendedWatcher,
    stop: Arc<AtomicBool>,
}

#[derive(Default)]
pub struct WorkspaceWatcherState(Mutex<Option<WatcherHandle>>);

pub fn should_ignore_watch_path(path: &Path) -> bool {
    for component in path.components() {
        if let Component::Normal(part) = component {
            let text = part.to_string_lossy();
            if IGNORED_COMPONENTS.iter().any(|ignored| *ignored == text) {
                return true;
            }
        }
    }
    path.extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| ext.eq_ignore_ascii_case("tmp"))
        .unwrap_or(false)
}

pub fn classify_event_kind(kind: &EventKind) -> Option<&'static str> {
    match kind {
        EventKind::Access(_) | EventKind::Other => None,
        EventKind::Create(_) => Some("create"),
        EventKind::Remove(_) => Some("remove"),
        EventKind::Modify(_) => Some("modify"),
        EventKind::Any => Some("any"),
    }
}

impl WorkspaceWatcherState {
    pub fn stop_watching(&self) {
        if let Ok(mut guard) = self.0.lock() {
            if let Some(handle) = guard.take() {
                handle.stop.store(true, Ordering::Relaxed);
            }
        }
    }

    pub fn start_watching(&self, app: AppHandle, canonical_root: PathBuf) -> Result<(), String> {
        self.stop_watching();

        let (tx, rx) = mpsc::channel::<notify::Result<Event>>();
        let mut watcher = recommended_watcher(tx)
            .map_err(|e| format!("Failed initializing file watcher: {e}"))?;
        watcher
            .watch(&canonical_root, RecursiveMode::Recursive)
            .map_err(|e| format!("Failed watching workspace folder: {e}"))?;

        let stop = Arc::new(AtomicBool::new(false));
        let thread_stop = Arc::clone(&stop);

        std::thread::spawn(move || {
            let mut pending_paths = BTreeSet::<String>::new();
            let mut combined_kind: Option<&'static str> = None;
            let mut last_event_at: Option<Instant> = None;

            loop {
                if thread_stop.load(Ordering::Relaxed) {
                    break;
                }

                match rx.recv_timeout(Duration::from_millis(DEBOUNCE_WINDOW_MS)) {
                    Ok(Ok(event)) => {
                        let Some(kind_label) = classify_event_kind(&event.kind) else {
                            continue;
                        };
                        let mut matched_any = false;
                        for path in &event.paths {
                            if should_ignore_watch_path(path) {
                                continue;
                            }
                            let display = match std::fs::canonicalize(path) {
                                Ok(canonical) => {
                                    if !canonical.starts_with(&canonical_root) {
                                        continue;
                                    }
                                    to_display_path(&canonical)
                                }
                                Err(_) => to_display_path(path),
                            };
                            pending_paths.insert(display);
                            matched_any = true;
                        }
                        if matched_any {
                            combined_kind = Some(match combined_kind {
                                None => kind_label,
                                Some(prev) if prev == kind_label => prev,
                                Some(_) => "any",
                            });
                            last_event_at = Some(Instant::now());
                        }
                    }
                    Ok(Err(_)) => {}
                    Err(mpsc::RecvTimeoutError::Timeout) => {}
                    Err(mpsc::RecvTimeoutError::Disconnected) => break,
                }

                let should_flush = !pending_paths.is_empty()
                    && (pending_paths.len() >= 100
                        || last_event_at
                            .map(|t| t.elapsed() >= Duration::from_millis(DEBOUNCE_WINDOW_MS))
                            .unwrap_or(false));

                if should_flush {
                    let payload = FsChangeEventPayload {
                        paths: pending_paths.iter().cloned().collect(),
                        kind: combined_kind.unwrap_or("any").to_string(),
                    };
                    pending_paths.clear();
                    combined_kind = None;
                    last_event_at = None;
                    let _ = app.emit("workspace://fs-changed", payload);
                }
            }
        });

        let mut guard = self
            .0
            .lock()
            .map_err(|_| "Watcher state lock poisoned.".to_string())?;
        *guard = Some(WatcherHandle {
            _watcher: watcher,
            stop,
        });

        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ignores_noisy_build_and_temp_paths() {
        assert!(should_ignore_watch_path(Path::new(r"C:\repo\node_modules\pkg\index.js")));
        assert!(should_ignore_watch_path(Path::new(r"C:\repo\.git\HEAD")));
        assert!(should_ignore_watch_path(Path::new(r"C:\repo\.torqcode\settings.json.tmp")));
        assert!(!should_ignore_watch_path(Path::new(r"C:\repo\src\App.tsx")));
    }

    #[test]
    fn ignores_non_mutating_access_events() {
        assert_eq!(
            classify_event_kind(&EventKind::Access(notify::event::AccessKind::Any)),
            None
        );
        assert_eq!(
            classify_event_kind(&EventKind::Modify(notify::event::ModifyKind::Any)),
            Some("modify")
        );
    }
}
