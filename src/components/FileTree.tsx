import { getBaseName } from '../editor/monacoSetup';
import type { FileTreeEntry } from '../types/workspace';

interface FileTreeProps {
  workspaceRoot: string | null;
  rootEntries: FileTreeEntry[];
  childrenByDir: Record<string, FileTreeEntry[]>;
  expandedDirs: Record<string, boolean>;
  loadingDirs: Record<string, boolean>;
  activeFile: string | null;
  dirtyPaths: Set<string>;
  onOpenFolder: () => void;
  onToggleDir: (dirPath: string) => void;
  onOpenFile: (filePath: string) => void;
}

interface TreeRowsProps {
  entries: FileTreeEntry[];
  depth: number;
  childrenByDir: Record<string, FileTreeEntry[]>;
  expandedDirs: Record<string, boolean>;
  loadingDirs: Record<string, boolean>;
  activeFile: string | null;
  dirtyPaths: Set<string>;
  onToggleDir: (dirPath: string) => void;
  onOpenFile: (filePath: string) => void;
}

function TreeRows({
  entries,
  depth,
  childrenByDir,
  expandedDirs,
  loadingDirs,
  activeFile,
  dirtyPaths,
  onToggleDir,
  onOpenFile,
}: TreeRowsProps) {
  return (
    <>
      {entries.map((entry) => {
        const isExpanded = Boolean(expandedDirs[entry.path]);
        const isLoading = Boolean(loadingDirs[entry.path]);
        const isActive = entry.path === activeFile;
        const isDirty = dirtyPaths.has(entry.path);
        const paddingLeft = 10 + depth * 14;

        if (entry.isDir) {
          const childEntries = childrenByDir[entry.path] ?? [];
          return (
            <div key={entry.path}>
              <button
                type="button"
                className="tree-row tree-dir"
                style={{ paddingLeft }}
                onClick={() => onToggleDir(entry.path)}
                title={entry.path}
              >
                <span className="tree-chevron">{isExpanded ? '▾' : '▸'}</span>
                <span className="tree-label">{entry.name}</span>
                {isLoading && <span className="tree-badge">...</span>}
              </button>
              {isExpanded && (
                <TreeRows
                  entries={childEntries}
                  depth={depth + 1}
                  childrenByDir={childrenByDir}
                  expandedDirs={expandedDirs}
                  loadingDirs={loadingDirs}
                  activeFile={activeFile}
                  dirtyPaths={dirtyPaths}
                  onToggleDir={onToggleDir}
                  onOpenFile={onOpenFile}
                />
              )}
            </div>
          );
        }

        return (
          <button
            key={entry.path}
            type="button"
            className={`tree-row tree-file${isActive ? ' active' : ''}`}
            style={{ paddingLeft }}
            onClick={() => onOpenFile(entry.path)}
            title={entry.path}
          >
            <span className="tree-file-dot">{isDirty ? '●' : '·'}</span>
            <span className="tree-label">{entry.name}</span>
          </button>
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
  dirtyPaths,
  onOpenFolder,
  onToggleDir,
  onOpenFile,
}: FileTreeProps) {
  return (
    <aside className="sidebar-content">
      <div className="sidebar-header">
        <span className="sidebar-title" title={workspaceRoot ?? 'No folder opened'}>
          {workspaceRoot ? getBaseName(workspaceRoot) : 'EXPLORER'}
        </span>
        <button type="button" className="btn-secondary btn-small" onClick={onOpenFolder}>
          Open Folder
        </button>
      </div>

      {!workspaceRoot ? (
        <div className="sidebar-empty">
          <p>No project folder open.</p>
          <button type="button" className="btn-primary" onClick={onOpenFolder}>
            Open Project Folder
          </button>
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
            dirtyPaths={dirtyPaths}
            onToggleDir={onToggleDir}
            onOpenFile={onOpenFile}
          />
        </div>
      )}
    </aside>
  );
}
