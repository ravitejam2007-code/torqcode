mod ai;
mod ai_edits;
mod ai_history;
mod credentials;
mod fs_commands;
mod git;
mod logger;
mod persistence;
mod search;
mod settings;
mod terminal;
mod watcher;

use ai::AiState;
use credentials::AiSecretStoreState;
use fs_commands::WorkspaceSessionState;
use logger::DiagnosticLogger;
use tauri::{Manager, RunEvent};
use terminal::TerminalManager;
use watcher::WorkspaceWatcherState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(WorkspaceSessionState::default())
        .manage(DiagnosticLogger::new())
        .manage(WorkspaceWatcherState::default())
        .manage(TerminalManager::default())
        .manage(AiSecretStoreState::default())
        .manage(AiState::default())
        .setup(|app| {
            if let Ok(log_dir) = app.path().app_log_dir() {
                let logger = app.state::<DiagnosticLogger>();
                logger.init(log_dir);
                logger.log(
                    "INFO",
                    &format!("Torqcode v{} started", env!("CARGO_PKG_VERSION")),
                );
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            fs_commands::open_workspace,
            fs_commands::list_directory,
            fs_commands::read_text_file,
            fs_commands::write_text_file,
            fs_commands::create_file,
            fs_commands::create_directory,
            fs_commands::rename_entry,
            fs_commands::delete_entry,
            fs_commands::reveal_in_explorer,
            persistence::load_workspace_state,
            persistence::save_workspace_state,
            settings::load_settings,
            settings::save_global_settings,
            settings::save_project_settings,
            search::search_in_workspace,
            terminal::create_terminal,
            terminal::write_terminal,
            terminal::resize_terminal,
            terminal::close_terminal,
            logger::log_diagnostic,
            logger::get_recent_logs,
            credentials::save_ai_api_key,
            credentials::get_ai_credential_status,
            credentials::delete_ai_api_key,
            ai::load_ai_config,
            ai::save_ai_config,
            ai::send_ai_chat,
            ai::cancel_ai_chat,
            git::git_get_status,
            git::git_get_diff,
            git::git_stage_paths,
            git::git_unstage_paths,
            git::git_commit,
            ai_edits::ai_preview_file_target,
            ai_edits::ai_apply_file_edit,
            ai_edits::ai_undo_file_edit,
            ai_history::load_ai_task_history,
            ai_history::save_ai_task_history,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Torqcode");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            app_handle.state::<TerminalManager>().close_all();
            app_handle.state::<WorkspaceWatcherState>().stop_watching();
        }
    });
}
