import { isBufferDirty } from '../state/workspaceStore';
import type { EditorGroupIndex, OpenBuffer } from '../types/workspace';

interface TabBarProps {
  groupIndex: EditorGroupIndex;
  openFiles: string[];
  buffersByPath: Record<string, OpenBuffer>;
  activeFile: string | null;
  isFocusedGroup: boolean;
  splitOpen: boolean;
  canReopenClosed: boolean;
  onSelectTab: (path: string) => void;
  onCloseTab: (path: string) => void;
  onReopenClosed: () => void;
  onToggleSplit: () => void;
  onCloseGroup?: () => void;
}

export function TabBar({
  groupIndex,
  openFiles,
  buffersByPath,
  activeFile,
  isFocusedGroup,
  splitOpen,
  canReopenClosed,
  onSelectTab,
  onCloseTab,
  onReopenClosed,
  onToggleSplit,
  onCloseGroup,
}: TabBarProps) {
  return (
    <div className={`tab-bar${isFocusedGroup ? ' focused-group' : ''}`}>
      <div className="tab-list" role="tablist" aria-label={`Editor group ${groupIndex + 1} files`}>
        {openFiles.map((filePath) => {
          const buffer = buffersByPath[filePath];
          if (!buffer) {
            return null;
          }
          const isActive = filePath === activeFile;
          const dirty = isBufferDirty(buffer);
          const hasExternal = Boolean(buffer.externallyModified || buffer.externallyDeleted);

          return (
            <div
              key={filePath}
              role="tab"
              aria-selected={isActive}
              className={`tab-item${isActive ? ' active' : ''}`}
              title={filePath}
              onClick={() => onSelectTab(filePath)}
            >
              <span className="tab-name">{buffer.name}</span>
              {hasExternal && (
                <span
                  className="tab-external"
                  title={
                    buffer.externallyDeleted
                      ? 'Deleted externally on disk'
                      : 'Modified externally on disk'
                  }
                >
                  !
                </span>
              )}
              {dirty && (
                <span className="tab-dirty" aria-label="Unsaved changes" title="Unsaved changes">
                  ●
                </span>
              )}
              <button
                type="button"
                className="tab-close"
                aria-label={`Close ${buffer.name}`}
                onClick={(event) => {
                  event.stopPropagation();
                  onCloseTab(filePath);
                }}
              >
                ×
              </button>
            </div>
          );
        })}
      </div>

      <div className="tab-bar-tools">
        {groupIndex === 0 && canReopenClosed && (
          <button
            type="button"
            className="btn-secondary btn-small"
            onClick={onReopenClosed}
            title="Reopen Closed File (Ctrl+Shift+T)"
          >
            Reopen
          </button>
        )}
        {groupIndex === 0 && (
          <button
            type="button"
            className="btn-secondary btn-small"
            onClick={onToggleSplit}
            title="Toggle Split Editor (Ctrl+\)"
          >
            {splitOpen ? 'Unsplit' : 'Split'}
          </button>
        )}
        {groupIndex === 1 && onCloseGroup && (
          <button
            type="button"
            className="btn-secondary btn-small"
            onClick={onCloseGroup}
            title="Close Split Group"
          >
            × Group
          </button>
        )}
      </div>
    </div>
  );
}
