import { isBufferDirty } from '../state/workspaceStore';
import type { OpenBuffer } from '../types/workspace';

interface TabBarProps {
  buffers: OpenBuffer[];
  activeFile: string | null;
  onSelectTab: (path: string) => void;
  onCloseTab: (path: string) => void;
}

export function TabBar({ buffers, activeFile, onSelectTab, onCloseTab }: TabBarProps) {
  if (buffers.length === 0) {
    return <div className="tab-bar tab-bar-empty" />;
  }

  return (
    <div className="tab-bar" role="tablist" aria-label="Open files">
      {buffers.map((buffer) => {
        const isActive = buffer.path === activeFile;
        const dirty = isBufferDirty(buffer);
        return (
          <div
            key={buffer.path}
            role="tab"
            aria-selected={isActive}
            className={`tab-item${isActive ? ' active' : ''}`}
            title={buffer.path}
            onClick={() => onSelectTab(buffer.path)}
          >
            <span className="tab-name">{buffer.name}</span>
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
                onCloseTab(buffer.path);
              }}
            >
              ×
            </button>
          </div>
        );
      })}
    </div>
  );
}
