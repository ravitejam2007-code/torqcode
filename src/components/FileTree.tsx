import { getBaseName } from '../editor/monacoSetup';
import type { FileTreeEntry } from '../types/workspace';

interface FileTreeProps {
  workspaceRoot: string | null;
  rootEntries: FileTreeEntry[];
  childrenByDir: Record<string, FileTreeEntry[]>;
  expandedDirs: Record<string, boolean>;
  loadingDirs: Record<string, boolean>;
  activeFile: string | null;
  selectedDir: string | null;
  dirtyPaths: Set<string>;
  recentProjects: string[];
  onOpenFolder: () => void;
  onOpenRecentProject: (path: string) => void;
  onSelectDir: (dirPath: string) => void;
  onToggleDir: (dirPath: string) => void;
  onOpenFile: (filePath: string) => void;
  onOpenFileInSplit: (filePath: string) => void;
  onCreateFile: (parentDir: string) => void;
  onCreateDirectory: (parentDir: string) => void;
  onRenameEntry: (entry: FileTreeEntry) => void;
  onDeleteEntry: (entry: FileTreeEntry) => void;
  onRevealEntry: (entry: FileTreeEntry) => void;
  onRefreshTree: () => void;
}

interface TreeRowsProps {
  entries: FileTreeEntry[];
  depth: number;
  childrenByDir: Record<string, FileTreeEntry[]>;
  expandedDirs: Record<string, boolean>;
  loadingDirs: Record<string, boolean>;
  activeFile: string | null;
  selectedDir: string | null;
  dirtyPaths: Set<string>;
  onSelectDir: (dirPath: string) => void;
  onToggleDir: (dirPath: string) => void;
  onOpenFile: (filePath: string) => void;
  onOpenFileInSplit: (filePath: string) => void;
  onCreateFile: (parentDir: string) => void;
  onCreateDirectory: (parentDir: string) => void;
  onRenameEntry: (entry: FileTreeEntry) => void;
  onDeleteEntry: (entry: FileTreeEntry) => void;
  onRevealEntry: (entry: FileTreeEntry) => void;
}

function TreeRows({
  entries,
  depth,
  childrenByDir,
  expandedDirs,
  loadingDirs,
  activeFile,
  selectedDir,
  dirtyPaths,
  onSelectDir,
  onToggleDir,
  onOpenFile,
  onOpenFileInSplit,
  onCreateFile,
  onCreateDirectory,
  onRenameEntry,
  onDeleteEntry,
  onRevealEntry,
}: TreeRowsProps) {
  return (
    <>
      {entries.map((entry) => {
        const isExpanded = Boolean(expandedDirs[entry.path]);
        const isLoading = Boolean(loadingDirs[entry.path]);
        const isActive = !entry.isDir && entry.path === activeFile;
        const isSelectedDir = entry.isDir && entry.path === selectedDir;
        const isDirty = dirtyPaths.has(entry.path);
        const paddingLeft = 10 + depth * 14;

        if (entry.isDir) {
          const childEntries = childrenByDir[entry.path] ?? [];
          return (
            <div key={entry.path}>
              <div
                className={`tree-row-wrap${isSelectedDir ? ' selected-dir' : ''}`}
                style={{ paddingLeft }}
              >
                <button
                  type="button"
                  className="tree-row tree-dir"
                  onClick={() => {
                    onSelectDir(entry.path);
                    onToggleDir(entry.path);
                  }}
                  title={entry.path}
                >
                  <span className="tree-chevron">{isExpanded ? '▾' : '▸'}</span>
                  <span className="tree-label">{entry.name}</span>
                  {isLoading && <span className="tree-badge">...</span>}
                </button>
                <div className="tree-row-actions">
                  <button
                    type="button"
                    className="tree-action-btn"
                    title="New File inside folder"
                    aria-label={`New File in ${entry.name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onCreateFile(entry.path);
                    }}
                  >
                    +F
                  </button>
                  <button
                    type="button"
                    className="tree-action-btn"
                    title="New Folder inside folder"
                    aria-label={`New Folder in ${entry.name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onCreateDirectory(entry.path);
                    }}
                  >
                    +D
                  </button>
                  <button
                    type="button"
                    className="tree-action-btn"
                    title="Rename"
                    aria-label={`Rename ${entry.name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onRenameEntry(entry);
                    }}
                  >
                    Ren
                  </button>
                  <button
                    type="button"
                    className="tree-action-btn"
                    title="Reveal in File Explorer"
                    aria-label={`Reveal ${entry.name} in Explorer`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onRevealEntry(entry);
                    }}
                  >
                    Exp
                  </button>
                  <button
                    type="button"
                    className="tree-action-btn danger"
                    title="Delete folder"
                    aria-label={`Delete ${entry.name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteEntry(entry);
                    }}
                  >
                    Del
                  </button>
                </div>
              </div>
              {isExpanded && (
                <TreeRows
                  entries={childEntries}
                  depth={depth + 1}
                  childrenByDir={childrenByDir}
                  expandedDirs={expandedDirs}
                  loadingDirs={loadingDirs}
                  activeFile={activeFile}
                  selectedDir={selectedDir}
                  dirtyPaths={dirtyPaths}
                  onSelectDir={onSelectDir}
                  onToggleDir={onToggleDir}
                  onOpenFile={onOpenFile}
                  onOpenFileInSplit={onOpenFileInSplit}
                  onCreateFile={onCreateFile}
                  onCreateDirectory={onCreateDirectory}
                  onRenameEntry={onRenameEntry}
                  onDeleteEntry={onDeleteEntry}
                  onRevealEntry={onRevealEntry}
                />
              )}
            </div>
          );
        }

        return (
          <div
            key={entry.path}
            className={`tree-row-wrap${isActive ? ' active' : ''}`}
            style={{ paddingLeft }}
          >
            <button
              type="button"
              className={`tree-row tree-file${isActive ? ' active' : ''}`}
              onClick={() => onOpenFile(entry.path)}
              title={entry.path}
            >
              <span className="tree-file-dot">{isDirty ? '●' : '·'}</span>
              <span className="tree-label">{entry.name}</span>
            </button>
            <div className="tree-row-actions">
              <button
                type="button"
                className="tree-action-btn"
                title="Open in Split Right"
                aria-label={`Open ${entry.name} in split`}
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenFileInSplit(entry.path);
                }}
              >
                Split
              </button>
              <button
                type="button"
                className="tree-action-btn"
                title="Rename"
                aria-label={`Rename ${entry.name}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onRenameEntry(entry);
                }}
              >
                Ren
              </button>
              <button
                type="button"
                className="tree-action-btn"
                title="Reveal in File Explorer"
                aria-label={`Reveal ${entry.name} in Explorer`}
                onClick={(e) => {
                  e.stopPropagation();
                  onRevealEntry(entry);
                }}
              >
                Exp
              </button>
              <button
                type="button"
                className="tree-action-btn danger"
                title="Delete file"
                aria-label={`Delete ${entry.name}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onDeleteEntry(entry);
                }}
              >
                Del
              </button>
            </div>
          </div>
        );
      })}
    </>
  );
}

export function FileTree({
  workspaceRoot,
  rootEntries,
  childrenByDir,
  expandedDirs,
  loadingDirs,
  activeFile,
  selectedDir,
  dirtyPaths,
  recentProjects,
  onOpenFolder,
  onOpenRecentProject,
  onSelectDir,
  onToggleDir,
  onOpenFile,
  onOpenFileInSplit,
  onCreateFile,
  onCreateDirectory,
  onRenameEntry,
  onDeleteEntry,
  onRevealEntry,
  onRefreshTree,
}: FileTreeProps) {
  const targetCreateDir = selectedDir ?? workspaceRoot;

  return (
    <aside className="sidebar-content">
      <div className="sidebar-header">
        <span className="sidebar-title" title={workspaceRoot ?? 'No folder opened'}>
          {workspaceRoot ? getBaseName(workspaceRoot) : 'EXPLORER'}
        </span>
        <div className="sidebar-header-actions">
          {workspaceRoot && targetCreateDir && (
            <>
              <button
                type="button"
                className="btn-secondary btn-small"
                title={`New File in ${getBaseName(targetCreateDir)}`}
                onClick={() => onCreateFile(targetCreateDir)}
              >
                +File
              </button>
              <button
                type="button"
                className="btn-secondary btn-small"
                title={`New Folder in ${getBaseName(targetCreateDir)}`}
                onClick={() => onCreateDirectory(targetCreateDir)}
              >
                +Dir
              </button>
              <button
                type="button"
                className="btn-secondary btn-small"
                title="Refresh File Tree"
                onClick={onRefreshTree}
              >
                ↻
              </button>
            </>
          )}
          <button type="button" className="btn-secondary btn-small" onClick={onOpenFolder}>
            Open
          </button>
        </div>
      </div>

      {!workspaceRoot ? (
        <div className="sidebar-empty">
          <p>No project folder open.</p>
          <button type="button" className="btn-primary" onClick={onOpenFolder}>
            Open Project Folder
          </button>
          {recentProjects.length > 0 && (
            <div className="recent-list">
              <div className="recent-heading">Recent Projects</div>
              {recentProjects.map((projectPath) => (
                <button
                  key={projectPath}
                  type="button"
                  className="recent-item"
                  title={projectPath}
                  onClick={() => onOpenRecentProject(projectPath)}
                >
                  <span className="recent-name">{getBaseName(projectPath)}</span>
                  <span className="recent-path">{projectPath}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      ) : rootEntries.length === 0 ? (
        <div className="sidebar-empty">
          <p>This folder is empty.</p>
        </div>
      ) : (
        <div className="tree-scroll" role="tree" aria-label="Project Files">
          <TreeRows
            entries={rootEntries}
            depth={0}
            childrenByDir={childrenByDir}
            expandedDirs={expandedDirs}
            loadingDirs={loadingDirs}
            activeFile={activeFile}
            selectedDir={selectedDir}
            dirtyPaths={dirtyPaths}
            onSelectDir={onSelectDir}
            onToggleDir={onToggleDir}
            onOpenFile={onOpenFile}
            onOpenFileInSplit={onOpenFileInSplit}
            onCreateFile={onCreateFile}
            onCreateDirectory={onCreateDirectory}
            onRenameEntry={onRenameEntry}
            onDeleteEntry={onDeleteEntry}
            onRevealEntry={onRevealEntry}
          />
        </div>
      )}
    </aside>
  );
}
