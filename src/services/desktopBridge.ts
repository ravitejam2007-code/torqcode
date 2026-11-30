import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { open } from '@tauri-apps/plugin-dialog';
import type {
  AIChatRequest,
  AIChatResponse,
  AIConfigBundle,
  AICredentialStatus,
  AIProviderConfig,
} from '../ai/types';
import type {
  AiApplyEditResult,
  AiEditPreviewTarget,
  AiUndoEditResult,
  CreateTerminalResult,
  DiagnosticLevel,
  EditorSettings,
  FileTreeEntry,
  FsChangeEventPayload,
  GitCommitResult,
  GitDiffPayload,
  GitStatusSnapshot,
  OpenWorkspaceResult,
  PartialEditorSettings,
  SearchResult,
  SettingsBundle,
  TerminalDataPayload,
  TerminalExitPayload,
  WorkspaceState,
} from '../types/workspace';

export async function pickWorkspaceFolder(): Promise<string | null> {
  const selected = await open({
    directory: true,
    multiple: false,
    title: 'Open Project Folder',
  });
  return typeof selected === 'string' ? selected : null;
}

export async function openWorkspace(path: string): Promise<OpenWorkspaceResult> {
  return invoke<OpenWorkspaceResult>('open_workspace', { path });
}

export async function listDirectory(dirPath: string): Promise<FileTreeEntry[]> {
  return invoke<FileTreeEntry[]>('list_directory', { dirPath });
}

export async function readTextFile(filePath: string): Promise<string> {
  return invoke<string>('read_text_file', { filePath });
}

export async function writeTextFile(filePath: string, content: string): Promise<void> {
  return invoke<void>('write_text_file', { filePath, content });
}

export async function createFile(parentDir: string, name: string): Promise<FileTreeEntry> {
  return invoke<FileTreeEntry>('create_file', { parentDir, name });
}

export async function createDirectory(parentDir: string, name: string): Promise<FileTreeEntry> {
  return invoke<FileTreeEntry>('create_directory', { parentDir, name });
}

export async function renameEntry(targetPath: string, newName: string): Promise<FileTreeEntry> {
  return invoke<FileTreeEntry>('rename_entry', { targetPath, newName });
}

export async function deleteEntry(targetPath: string): Promise<void> {
  return invoke<void>('delete_entry', { targetPath });
}

export async function revealInExplorer(targetPath: string): Promise<void> {
  return invoke<void>('reveal_in_explorer', { targetPath });
}

export async function loadWorkspaceState(): Promise<WorkspaceState> {
  return invoke<WorkspaceState>('load_workspace_state');
}

export async function saveWorkspaceState(state: WorkspaceState): Promise<void> {
  return invoke<void>('save_workspace_state', { state });
}

export async function loadSettings(): Promise<SettingsBundle> {
  return invoke<SettingsBundle>('load_settings');
}

export async function saveGlobalSettings(settings: EditorSettings): Promise<SettingsBundle> {
  return invoke<SettingsBundle>('save_global_settings', { settings });
}

export async function saveProjectSettings(
  project: PartialEditorSettings,
): Promise<SettingsBundle> {
  return invoke<SettingsBundle>('save_project_settings', { project });
}

export async function searchInWorkspace(
  query: string,
  caseSensitive: boolean,
  maxResults = 500,
): Promise<SearchResult> {
  return invoke<SearchResult>('search_in_workspace', {
    query,
    caseSensitive,
    maxResults,
  });
}

export async function createTerminal(
  cols: number,
  rows: number,
  shellOverride?: string | null,
): Promise<CreateTerminalResult> {
  return invoke<CreateTerminalResult>('create_terminal', {
    cols,
    rows,
    shellOverride: shellOverride ?? null,
  });
}

export async function writeTerminal(id: string, data: string): Promise<void> {
  return invoke<void>('write_terminal', { id, data });
}

export async function resizeTerminal(id: string, cols: number, rows: number): Promise<void> {
  return invoke<void>('resize_terminal', { id, cols, rows });
}

export async function closeTerminal(id: string): Promise<void> {
  return invoke<void>('close_terminal', { id });
}

export async function getRecentLogs(): Promise<string[]> {
  return invoke<string[]>('get_recent_logs');
}

export async function logDiagnostic(level: DiagnosticLevel, message: string): Promise<void> {
  try {
    await invoke<void>('log_diagnostic', { level, message });
  } catch {
    // Diagnostic logging must never disrupt editor operations.
  }
}

export async function onWorkspaceFsChanged(
  handler: (payload: FsChangeEventPayload) => void,
): Promise<UnlistenFn> {
  return listen<FsChangeEventPayload>('workspace://fs-changed', (event) => {
    handler(event.payload);
  });
}

export async function onTerminalData(
  handler: (payload: TerminalDataPayload) => void,
): Promise<UnlistenFn> {
  return listen<TerminalDataPayload>('terminal://data', (event) => {
    handler(event.payload);
  });
}

export async function onTerminalExit(
  handler: (payload: TerminalExitPayload) => void,
): Promise<UnlistenFn> {
  return listen<TerminalExitPayload>('terminal://exit', (event) => {
    handler(event.payload);
  });
}

export async function loadAiConfig(): Promise<AIConfigBundle> {
  return invoke<AIConfigBundle>('load_ai_config');
}

export async function saveAiConfig(config: AIProviderConfig): Promise<AIConfigBundle> {
  return invoke<AIConfigBundle>('save_ai_config', { config });
}

export async function saveAiApiKey(
  providerId: string,
  apiKey: string,
): Promise<AICredentialStatus> {
  return invoke<AICredentialStatus>('save_ai_api_key', { providerId, apiKey });
}

export async function getAiCredentialStatus(providerId: string): Promise<AICredentialStatus> {
  return invoke<AICredentialStatus>('get_ai_credential_status', { providerId });
}

export async function deleteAiApiKey(providerId: string): Promise<AICredentialStatus> {
  return invoke<AICredentialStatus>('delete_ai_api_key', { providerId });
}

export async function sendAiChat(request: AIChatRequest): Promise<AIChatResponse> {
  return invoke<AIChatResponse>('send_ai_chat', { request });
}

export async function cancelAiChat(requestId: string): Promise<void> {
  return invoke<void>('cancel_ai_chat', { requestId });
}

export async function gitGetStatus(): Promise<GitStatusSnapshot> {
  return invoke<GitStatusSnapshot>('git_get_status');
}

export async function gitGetDiff(path: string, staged: boolean): Promise<GitDiffPayload> {
  return invoke<GitDiffPayload>('git_get_diff', { path, staged });
}

export async function gitStagePaths(paths: string[]): Promise<void> {
  return invoke<void>('git_stage_paths', { paths });
}

export async function gitUnstagePaths(paths: string[]): Promise<void> {
  return invoke<void>('git_unstage_paths', { paths });
}

export async function gitCommit(message: string): Promise<GitCommitResult> {
  return invoke<GitCommitResult>('git_commit', { message });
}

export async function aiPreviewFileTarget(relativePath: string): Promise<AiEditPreviewTarget> {
  return invoke<AiEditPreviewTarget>('ai_preview_file_target', { relativePath });
}

export async function aiApplyFileEdit(params: {
  relativePath: string;
  expectedBeforeHash: string | null;
  existedBefore: boolean;
  newContent: string;
}): Promise<AiApplyEditResult> {
  return invoke<AiApplyEditResult>('ai_apply_file_edit', params);
}

export async function aiUndoFileEdit(params: {
  relativePath: string;
  expectedCurrentHash: string;
  restoreExisted: boolean;
  restoreContent: string | null;
}): Promise<AiUndoEditResult> {
  return invoke<AiUndoEditResult>('ai_undo_file_edit', params);
}

export async function loadAiTaskHistory(): Promise<string | null> {
  return invoke<string | null>('load_ai_task_history');
}

export async function saveAiTaskHistory(historyJson: string): Promise<void> {
  return invoke<void>('save_ai_task_history', { historyJson });
}
