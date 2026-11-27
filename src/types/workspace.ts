export type DiagnosticLevel = 'INFO' | 'WARN' | 'ERROR';

export interface FileTreeEntry {
  name: string;
  path: string;
  isDir: boolean;
}

export interface OpenWorkspaceResult {
  rootPath: string;
  entries: FileTreeEntry[];
}

export interface OpenBuffer {
  path: string;
  name: string;
  content: string;
  savedContent: string;
  language: string;
}

export interface WorkspaceState {
  schemaVersion: number;
  workspaceRoot: string | null;
  openFiles: string[];
  activeFile: string | null;
  sidebarWidth: number;
}
