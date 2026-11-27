import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import type {
  DiagnosticLevel,
  FileTreeEntry,
  OpenWorkspaceResult,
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

export async function loadWorkspaceState(): Promise<WorkspaceState> {
  return invoke<WorkspaceState>('load_workspace_state');
}

export async function saveWorkspaceState(state: WorkspaceState): Promise<void> {
  return invoke<void>('save_workspace_state', { state });
}

export async function logDiagnostic(level: DiagnosticLevel, message: string): Promise<void> {
  try {
    await invoke<void>('log_diagnostic', { level, message });
  } catch {
    // Diagnostic logging must never disrupt editor operations.
  }
}
