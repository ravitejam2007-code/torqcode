mod fs_commands;
mod logger;
mod persistence;

use fs_commands::WorkspaceSessionState;
use logger::DiagnosticLogger;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(WorkspaceSessionState::default())
        .manage(DiagnosticLogger::new())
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
            persistence::load_workspace_state,
            persistence::save_workspace_state,
            logger::log_diagnostic,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Torqcode");
}
