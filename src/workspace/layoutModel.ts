import type {
  DockZone,
  FloatingBounds,
  PanelLayoutState,
  WorkbenchPanelId,
  WorkspaceLayoutState,
} from '../types/workspace';

export const WORKBENCH_PANEL_IDS: readonly WorkbenchPanelId[] = [
  'explorer',
  'search',
  'ai-chat',
  'terminal',
];

export const VALID_DOCK_ZONES: readonly DockZone[] = [
  'left',
  'right',
  'bottom',
  'floating',
  'hidden',
];

export const UNAVAILABLE_PANEL_LABELS: Record<string, string> = {
  git: 'Git Status / Source Control',
  diff: 'Standalone Diff View',
  debug: 'Debugger (DAP)',
};

export interface WorkbenchPanelMetadata {
  id: WorkbenchPanelId;
  label: string;
  defaultDock: DockZone;
}

export const PANEL_METADATA: Record<WorkbenchPanelId, WorkbenchPanelMetadata> = {
  explorer: { id: 'explorer', label: 'Explorer', defaultDock: 'left' },
  search: { id: 'search', label: 'Search', defaultDock: 'left' },
  'ai-chat': { id: 'ai-chat', label: 'AI Chat', defaultDock: 'right' },
  terminal: { id: 'terminal', label: 'Terminal', defaultDock: 'bottom' },
};

export const DEFAULT_LEFT_DOCK_WIDTH = 260;
export const MIN_LEFT_DOCK_WIDTH = 180;
export const MAX_LEFT_DOCK_WIDTH = 520;

export const DEFAULT_RIGHT_DOCK_WIDTH = 340;
export const MIN_RIGHT_DOCK_WIDTH = 220;
export const MAX_RIGHT_DOCK_WIDTH = 560;

export const DEFAULT_BOTTOM_DOCK_HEIGHT = 220;
export const MIN_BOTTOM_DOCK_HEIGHT = 120;
export const MAX_BOTTOM_DOCK_HEIGHT = 500;

export const DEFAULT_FLOATING_WIDTH = 380;
export const DEFAULT_FLOATING_HEIGHT = 360;
export const MIN_FLOATING_WIDTH = 240;
export const MAX_FLOATING_WIDTH = 760;
export const MIN_FLOATING_HEIGHT = 180;
export const MAX_FLOATING_HEIGHT = 640;

export function createDefaultWorkspaceLayout(): WorkspaceLayoutState {
  return {
    panels: {
      explorer: { dock: 'left', order: 0 },
      search: { dock: 'left', order: 1 },
      'ai-chat': { dock: 'hidden', order: 0 },
      terminal: { dock: 'hidden', order: 0 },
    },
    leftWidth: DEFAULT_LEFT_DOCK_WIDTH,
    rightWidth: DEFAULT_RIGHT_DOCK_WIDTH,
    bottomHeight: DEFAULT_BOTTOM_DOCK_HEIGHT,
    activeLeftPanel: 'explorer',
    activeRightPanel: null,
    activeBottomPanel: null,
  };
}

export function isSupportedPanelId(value: unknown): value is WorkbenchPanelId {
  return typeof value === 'string' && WORKBENCH_PANEL_IDS.includes(value as WorkbenchPanelId);
}

export function isValidDockZone(value: unknown): value is DockZone {
  return typeof value === 'string' && VALID_DOCK_ZONES.includes(value as DockZone);
}

export function clampLeftWidth(width: number): number {
  if (!Number.isFinite(width) || width <= 0) {
    return DEFAULT_LEFT_DOCK_WIDTH;
  }
  return Math.min(MAX_LEFT_DOCK_WIDTH, Math.max(MIN_LEFT_DOCK_WIDTH, Math.round(width)));
}

export function clampRightWidth(width: number): number {
  if (!Number.isFinite(width) || width <= 0) {
    return DEFAULT_RIGHT_DOCK_WIDTH;
  }
  return Math.min(MAX_RIGHT_DOCK_WIDTH, Math.max(MIN_RIGHT_DOCK_WIDTH, Math.round(width)));
}

export function clampBottomHeight(height: number): number {
  if (!Number.isFinite(height) || height <= 0) {
    return DEFAULT_BOTTOM_DOCK_HEIGHT;
  }
  return Math.min(MAX_BOTTOM_DOCK_HEIGHT, Math.max(MIN_BOTTOM_DOCK_HEIGHT, Math.round(height)));
}

export function defaultFloatingBounds(index = 0): FloatingBounds {
  const offset = (index % 5) * 28;
  return {
    x: 160 + offset,
    y: 96 + offset,
    width: DEFAULT_FLOATING_WIDTH,
    height: DEFAULT_FLOATING_HEIGHT,
  };
}

export function clampFloatingBounds(
  bounds: Partial<FloatingBounds> | null | undefined,
  viewport?: { width: number; height: number },
  fallbackIndex = 0,
): FloatingBounds {
  const base = defaultFloatingBounds(fallbackIndex);
  const rawWidth = typeof bounds?.width === 'number' && Number.isFinite(bounds.width) ? bounds.width : base.width;
  const rawHeight =
    typeof bounds?.height === 'number' && Number.isFinite(bounds.height) ? bounds.height : base.height;

  const maxW = viewport ? Math.max(MIN_FLOATING_WIDTH, viewport.width - 32) : MAX_FLOATING_WIDTH;
  const maxH = viewport ? Math.max(MIN_FLOATING_HEIGHT, viewport.height - 64) : MAX_FLOATING_HEIGHT;

  const width = Math.min(MAX_FLOATING_WIDTH, maxW, Math.max(MIN_FLOATING_WIDTH, Math.round(rawWidth)));
  const height = Math.min(MAX_FLOATING_HEIGHT, maxH, Math.max(MIN_FLOATING_HEIGHT, Math.round(rawHeight)));

  const rawX = typeof bounds?.x === 'number' && Number.isFinite(bounds.x) ? bounds.x : base.x;
  const rawY = typeof bounds?.y === 'number' && Number.isFinite(bounds.y) ? bounds.y : base.y;

  const maxX = viewport ? Math.max(12, viewport.width - Math.min(width, 160)) : 1600;
  const maxY = viewport ? Math.max(44, viewport.height - 80) : 1000;

  return {
    x: Math.min(maxX, Math.max(12, Math.round(rawX))),
    y: Math.min(maxY, Math.max(44, Math.round(rawY))),
    width,
    height,
  };
}

export function getPanelsInDock(
  layout: WorkspaceLayoutState,
  dock: DockZone,
): WorkbenchPanelId[] {
  return WORKBENCH_PANEL_IDS.filter((id) => layout.panels[id]?.dock === dock).sort(
    (a, b) => (layout.panels[a]?.order ?? 0) - (layout.panels[b]?.order ?? 0),
  );
}

function normalizeActivePanelForDock(
  layout: WorkspaceLayoutState,
  dock: 'left' | 'right' | 'bottom',
  candidate: WorkbenchPanelId | null | undefined,
): WorkbenchPanelId | null {
  const panels = getPanelsInDock(layout, dock);
  if (panels.length === 0) {
    return null;
  }
  if (candidate && panels.includes(candidate)) {
    return candidate;
  }
  return panels[0] ?? null;
}

export function normalizeWorkspaceLayout(
  raw: Partial<WorkspaceLayoutState> | null | undefined,
  legacyFallback?: {
    sidebarWidth?: number;
    terminalOpen?: boolean;
    terminalHeight?: number;
  },
): WorkspaceLayoutState {
  const defaults = createDefaultWorkspaceLayout();

  if (!raw || typeof raw !== 'object' || !raw.panels || typeof raw.panels !== 'object') {
    const migrated: WorkspaceLayoutState = {
      ...defaults,
      leftWidth:
        typeof legacyFallback?.sidebarWidth === 'number'
          ? clampLeftWidth(legacyFallback.sidebarWidth)
          : defaults.leftWidth,
      bottomHeight:
        typeof legacyFallback?.terminalHeight === 'number'
          ? clampBottomHeight(legacyFallback.terminalHeight)
          : defaults.bottomHeight,
      panels: {
        ...defaults.panels,
        terminal: {
          dock: legacyFallback?.terminalOpen ? 'bottom' : 'hidden',
          order: 0,
        },
      },
      activeBottomPanel: legacyFallback?.terminalOpen ? 'terminal' : null,
    };
    return migrated;
  }

  const nextPanels = {} as Record<WorkbenchPanelId, PanelLayoutState>;
  let floatingCounter = 0;

  for (const id of WORKBENCH_PANEL_IDS) {
    const rawEntry = (raw.panels as Record<string, Partial<PanelLayoutState> | undefined>)[id];
    const fallbackEntry = defaults.panels[id];
    const dockValid = isValidDockZone(rawEntry?.dock);
    const dock = dockValid ? (rawEntry!.dock as DockZone) : fallbackEntry.dock;
    const order =
      dockValid && typeof rawEntry?.order === 'number' && Number.isFinite(rawEntry.order) && rawEntry.order >= 0
        ? Math.round(rawEntry.order)
        : fallbackEntry.order;

    const floating =
      dock === 'floating' || rawEntry?.floating
        ? clampFloatingBounds(rawEntry?.floating, undefined, floatingCounter)
        : undefined;
    if (dock === 'floating') {
      floatingCounter += 1;
    }

    nextPanels[id] = floating ? { dock, order, floating } : { dock, order };
  }

  // Re-index panel orders deterministically within each dock zone.
  for (const dock of VALID_DOCK_ZONES) {
    const members = WORKBENCH_PANEL_IDS.filter((id) => nextPanels[id].dock === dock).sort(
      (a, b) => nextPanels[a].order - nextPanels[b].order,
    );
    members.forEach((id, idx) => {
      nextPanels[id] = { ...nextPanels[id], order: idx };
    });
  }

  const draft: WorkspaceLayoutState = {
    panels: nextPanels,
    leftWidth:
      typeof raw.leftWidth === 'number' ? clampLeftWidth(raw.leftWidth) : defaults.leftWidth,
    rightWidth:
      typeof raw.rightWidth === 'number' ? clampRightWidth(raw.rightWidth) : defaults.rightWidth,
    bottomHeight:
      typeof raw.bottomHeight === 'number'
        ? clampBottomHeight(raw.bottomHeight)
        : defaults.bottomHeight,
    activeLeftPanel: isSupportedPanelId(raw.activeLeftPanel) ? raw.activeLeftPanel : null,
    activeRightPanel: isSupportedPanelId(raw.activeRightPanel) ? raw.activeRightPanel : null,
    activeBottomPanel: isSupportedPanelId(raw.activeBottomPanel) ? raw.activeBottomPanel : null,
  };

  return {
    ...draft,
    activeLeftPanel: normalizeActivePanelForDock(draft, 'left', draft.activeLeftPanel),
    activeRightPanel: normalizeActivePanelForDock(draft, 'right', draft.activeRightPanel),
    activeBottomPanel: normalizeActivePanelForDock(draft, 'bottom', draft.activeBottomPanel),
  };
}

export function cloneWorkspaceLayout(layout: WorkspaceLayoutState): WorkspaceLayoutState {
  return normalizeWorkspaceLayout(JSON.parse(JSON.stringify(layout)) as WorkspaceLayoutState);
}

export function setActivePanelForDock(
  layout: WorkspaceLayoutState,
  dock: 'left' | 'right' | 'bottom',
  panelId: WorkbenchPanelId,
): WorkspaceLayoutState {
  if (layout.panels[panelId]?.dock !== dock) {
    return layout;
  }
  if (dock === 'left') {
    return { ...layout, activeLeftPanel: panelId };
  }
  if (dock === 'right') {
    return { ...layout, activeRightPanel: panelId };
  }
  return { ...layout, activeBottomPanel: panelId };
}

export function movePanelToDock(
  layout: WorkspaceLayoutState,
  panelId: WorkbenchPanelId,
  targetDock: DockZone,
  floatingBounds?: FloatingBounds,
): WorkspaceLayoutState {
  const current = layout.panels[panelId];
  if (!current) {
    return layout;
  }

  const existingInTarget = getPanelsInDock(layout, targetDock).filter((id) => id !== panelId);
  const nextPanels: Record<WorkbenchPanelId, PanelLayoutState> = {
    ...layout.panels,
    [panelId]: {
      dock: targetDock,
      order: existingInTarget.length,
      floating:
        targetDock === 'floating'
          ? clampFloatingBounds(floatingBounds ?? current.floating, undefined, existingInTarget.length)
          : current.floating,
    },
  };

  let next: WorkspaceLayoutState = {
    ...layout,
    panels: nextPanels,
  };

  if (targetDock === 'left') {
    next = { ...next, activeLeftPanel: panelId };
  } else if (targetDock === 'right') {
    next = { ...next, activeRightPanel: panelId };
  } else if (targetDock === 'bottom') {
    next = { ...next, activeBottomPanel: panelId };
  }

  return normalizeWorkspaceLayout(next);
}

export function reorderPanelInDock(
  layout: WorkspaceLayoutState,
  panelId: WorkbenchPanelId,
  direction: 'prev' | 'next',
): WorkspaceLayoutState {
  const dock = layout.panels[panelId]?.dock;
  if (dock !== 'left' && dock !== 'right' && dock !== 'bottom') {
    return layout;
  }
  const peers = getPanelsInDock(layout, dock);
  const index = peers.indexOf(panelId);
  const swapIndex = direction === 'prev' ? index - 1 : index + 1;
  if (index === -1 || swapIndex < 0 || swapIndex >= peers.length) {
    return layout;
  }

  const nextPeers = [...peers];
  const neighbor = nextPeers[swapIndex]!;
  nextPeers[swapIndex] = panelId;
  nextPeers[index] = neighbor;

  const nextPanels = { ...layout.panels };
  nextPeers.forEach((id, idx) => {
    nextPanels[id] = { ...nextPanels[id], order: idx };
  });

  return {
    ...layout,
    panels: nextPanels,
  };
}

export function updateFloatingPanelBounds(
  layout: WorkspaceLayoutState,
  panelId: WorkbenchPanelId,
  bounds: Partial<FloatingBounds>,
  viewport?: { width: number; height: number },
): WorkspaceLayoutState {
  const existing = layout.panels[panelId];
  if (!existing || existing.dock !== 'floating') {
    return layout;
  }
  return {
    ...layout,
    panels: {
      ...layout.panels,
      [panelId]: {
        ...existing,
        floating: clampFloatingBounds({ ...existing.floating, ...bounds }, viewport),
      },
    },
  };
}

export function restorePanelToDefaultOrFocus(
  layout: WorkspaceLayoutState,
  panelId: WorkbenchPanelId,
): WorkspaceLayoutState {
  const currentDock = layout.panels[panelId]?.dock ?? 'hidden';
  if (currentDock === 'hidden') {
    const targetDock = PANEL_METADATA[panelId].defaultDock;
    return movePanelToDock(layout, panelId, targetDock);
  }
  if (currentDock === 'left' || currentDock === 'right' || currentDock === 'bottom') {
    return setActivePanelForDock(layout, currentDock, panelId);
  }
  return layout;
}

