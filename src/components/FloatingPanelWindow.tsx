import type { DockZone, FloatingBounds, WorkbenchPanelId } from '../types/workspace';
import { clampFloatingBounds, PANEL_METADATA } from '../workspace/layoutModel';

export interface FloatingPanelWindowProps {
  panelId: WorkbenchPanelId;
  bounds: FloatingBounds;
  zIndex: number;
  onFocus: (panelId: WorkbenchPanelId) => void;
  onUpdateBounds: (
    panelId: WorkbenchPanelId,
    bounds: Partial<FloatingBounds>,
    viewport?: { width: number; height: number },
  ) => void;
  onDockPanel: (panelId: WorkbenchPanelId, targetDock: DockZone) => void;
  slotRefCallback: (panelId: WorkbenchPanelId, node: HTMLDivElement | null) => void;
}

export function FloatingPanelWindow({
  panelId,
  bounds,
  zIndex,
  onFocus,
  onUpdateBounds,
  onDockPanel,
  slotRefCallback,
}: FloatingPanelWindowProps) {
  function startDrag(startEvent: React.MouseEvent<HTMLDivElement>) {
    if ((startEvent.target as HTMLElement).closest('button')) {
      return;
    }
    startEvent.preventDefault();
    onFocus(panelId);

    const startX = startEvent.clientX;
    const startY = startEvent.clientY;
    const initial = bounds;

    const onMouseMove = (moveEvent: MouseEvent) => {
      const viewport = { width: window.innerWidth, height: window.innerHeight };
      const clamped = clampFloatingBounds(
        {
          ...initial,
          x: initial.x + (moveEvent.clientX - startX),
          y: initial.y + (moveEvent.clientY - startY),
        },
        viewport,
      );
      onUpdateBounds(panelId, clamped, viewport);
    };

    const onMouseUp = () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  }

  function startResize(startEvent: React.MouseEvent<HTMLDivElement>) {
    startEvent.preventDefault();
    startEvent.stopPropagation();
    onFocus(panelId);

    const startX = startEvent.clientX;
    const startY = startEvent.clientY;
    const initial = bounds;

    const onMouseMove = (moveEvent: MouseEvent) => {
      const viewport = { width: window.innerWidth, height: window.innerHeight };
      const clamped = clampFloatingBounds(
        {
          ...initial,
          width: initial.width + (moveEvent.clientX - startX),
          height: initial.height + (moveEvent.clientY - startY),
        },
        viewport,
      );
      onUpdateBounds(panelId, clamped, viewport);
    };

    const onMouseUp = () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  }

  return (
    <section
      className="floating-panel-window"
      style={{
        left: bounds.x,
        top: bounds.y,
        width: bounds.width,
        height: bounds.height,
        zIndex,
      }}
      aria-label={`${PANEL_METADATA[panelId].label} floating panel`}
      onMouseDown={() => onFocus(panelId)}
    >
      <div className="floating-panel-header" onMouseDown={startDrag}>
        <span className="floating-panel-title">{PANEL_METADATA[panelId].label} (Floating)</span>
        <div className="dock-actions">
          <button
            type="button"
            className="dock-action-btn"
            onClick={() => onDockPanel(panelId, 'left')}
            title="Dock to Left Sidebar"
          >
            Left
          </button>
          <button
            type="button"
            className="dock-action-btn"
            onClick={() => onDockPanel(panelId, 'right')}
            title="Dock to Right Panel"
          >
            Right
          </button>
          <button
            type="button"
            className="dock-action-btn"
            onClick={() => onDockPanel(panelId, 'bottom')}
            title="Dock to Bottom Panel"
          >
            Bottom
          </button>
          <button
            type="button"
            className="dock-action-btn"
            onClick={() => onDockPanel(panelId, 'hidden')}
            title="Hide panel"
            aria-label={`Hide ${PANEL_METADATA[panelId].label}`}
          >
            ×
          </button>
        </div>
      </div>

      <div ref={(el) => slotRefCallback(panelId, el)} className="floating-panel-body" />

      <div
        className="floating-resize-grip"
        role="separator"
        aria-label={`Resize floating ${PANEL_METADATA[panelId].label}`}
        onMouseDown={startResize}
      />
    </section>
  );
}
