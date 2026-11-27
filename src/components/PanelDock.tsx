import type { DockZone, WorkbenchPanelId } from '../types/workspace';
import { PANEL_METADATA } from '../workspace/layoutModel';

export interface PanelDockProps {
  dock: 'left' | 'right' | 'bottom';
  panelIds: WorkbenchPanelId[];
  activePanelId: WorkbenchPanelId | null;
  size: number;
  onSelectPanel: (panelId: WorkbenchPanelId) => void;
  onMovePanel: (panelId: WorkbenchPanelId, targetDock: DockZone) => void;
  onReorderPanel: (panelId: WorkbenchPanelId, direction: 'prev' | 'next') => void;
  slotRefCallback: (panelId: WorkbenchPanelId, node: HTMLDivElement | null) => void;
}

export function PanelDock({
  dock,
  panelIds,
  activePanelId,
  size,
  onSelectPanel,
  onMovePanel,
  onReorderPanel,
  slotRefCallback,
}: PanelDockProps) {
  if (panelIds.length === 0) {
    return null;
  }

  const resolvedActive =
    activePanelId && panelIds.includes(activePanelId) ? activePanelId : panelIds[0]!;
  const activeIndex = panelIds.indexOf(resolvedActive);

  const dockStyle =
    dock === 'bottom'
      ? { height: size }
      : { width: size };

  return (
    <section
      className={`panel-dock panel-dock-${dock}`}
      style={dockStyle}
      aria-label={`${dock} panel dock`}
    >
      <div className="dock-header">
        <div className="dock-tabs" role="tablist" aria-label={`${dock} docked panels`}>
          {panelIds.map((panelId) => {
            const active = panelId === resolvedActive;
            return (
              <button
                key={panelId}
                type="button"
                role="tab"
                aria-selected={active}
                className={`dock-tab${active ? ' active' : ''}`}
                onClick={() => onSelectPanel(panelId)}
              >
                {PANEL_METADATA[panelId].label}
              </button>
            );
          })}
        </div>

        <div className="dock-actions">
          {panelIds.length > 1 && (
            <>
              <button
                type="button"
                className="dock-action-btn"
                disabled={activeIndex <= 0}
                onClick={() => onReorderPanel(resolvedActive, 'prev')}
                title="Move tab earlier in dock"
                aria-label="Move panel tab left"
              >
                &lt;
              </button>
              <button
                type="button"
                className="dock-action-btn"
                disabled={activeIndex >= panelIds.length - 1}
                onClick={() => onReorderPanel(resolvedActive, 'next')}
                title="Move tab later in dock"
                aria-label="Move panel tab right"
              >
                &gt;
              </button>
            </>
          )}
          {dock !== 'left' && (
            <button
              type="button"
              className="dock-action-btn"
              onClick={() => onMovePanel(resolvedActive, 'left')}
              title="Move panel to Left Dock"
            >
              Left
            </button>
          )}
          {dock !== 'right' && (
            <button
              type="button"
              className="dock-action-btn"
              onClick={() => onMovePanel(resolvedActive, 'right')}
              title="Move panel to Right Dock"
            >
              Right
            </button>
          )}
          {dock !== 'bottom' && (
            <button
              type="button"
              className="dock-action-btn"
              onClick={() => onMovePanel(resolvedActive, 'bottom')}
              title="Move panel to Bottom Dock"
            >
              Bottom
            </button>
          )}
          <button
            type="button"
            className="dock-action-btn"
            onClick={() => onMovePanel(resolvedActive, 'floating')}
            title="Undock into floating panel"
          >
            Float
          </button>
          <button
            type="button"
            className="dock-action-btn"
            onClick={() => onMovePanel(resolvedActive, 'hidden')}
            title="Hide panel"
            aria-label={`Hide ${PANEL_METADATA[resolvedActive].label}`}
          >
            ×
          </button>
        </div>
      </div>

      <div className="dock-content">
        {panelIds.map((panelId) => (
          <div
            key={panelId}
            ref={(el) => slotRefCallback(panelId, el)}
            className={`dock-panel-slot${panelId === resolvedActive ? ' active' : ''}`}
          />
        ))}
      </div>
    </section>
  );
}
