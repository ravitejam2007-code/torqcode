import { describe, expect, it } from 'vitest';
import {
  clampBottomHeight,
  clampFloatingBounds,
  clampLeftWidth,
  clampRightWidth,
  createDefaultWorkspaceLayout,
  DEFAULT_BOTTOM_DOCK_HEIGHT,
  DEFAULT_LEFT_DOCK_WIDTH,
  DEFAULT_RIGHT_DOCK_WIDTH,
  getPanelsInDock,
  MAX_BOTTOM_DOCK_HEIGHT,
  MAX_FLOATING_HEIGHT,
  MAX_LEFT_DOCK_WIDTH,
  MAX_RIGHT_DOCK_WIDTH,
  MIN_BOTTOM_DOCK_HEIGHT,
  MIN_FLOATING_WIDTH,
  MIN_LEFT_DOCK_WIDTH,
  MIN_RIGHT_DOCK_WIDTH,
  movePanelToDock,
  normalizeWorkspaceLayout,
  reorderPanelInDock,
  restorePanelToDefaultOrFocus,
  updateFloatingPanelBounds,
} from '../layoutModel';

describe('workspace layout model', () => {
  it('creates safe default layout and clamps dock and floating dimensions', () => {
    const defaults = createDefaultWorkspaceLayout();
    expect(defaults.panels.explorer.dock).toBe('left');
    expect(defaults.panels.search.dock).toBe('left');
    expect(defaults.panels['ai-chat'].dock).toBe('hidden');
    expect(defaults.panels.terminal.dock).toBe('hidden');
    expect(defaults.activeLeftPanel).toBe('explorer');

    expect(clampLeftWidth(0)).toBe(DEFAULT_LEFT_DOCK_WIDTH);
    expect(clampLeftWidth(20)).toBe(MIN_LEFT_DOCK_WIDTH);
    expect(clampLeftWidth(999)).toBe(MAX_LEFT_DOCK_WIDTH);

    expect(clampRightWidth(NaN)).toBe(DEFAULT_RIGHT_DOCK_WIDTH);
    expect(clampRightWidth(50)).toBe(MIN_RIGHT_DOCK_WIDTH);
    expect(clampRightWidth(999)).toBe(MAX_RIGHT_DOCK_WIDTH);

    expect(clampBottomHeight(-10)).toBe(DEFAULT_BOTTOM_DOCK_HEIGHT);
    expect(clampBottomHeight(10)).toBe(MIN_BOTTOM_DOCK_HEIGHT);
    expect(clampBottomHeight(999)).toBe(MAX_BOTTOM_DOCK_HEIGHT);

    const bounds = clampFloatingBounds(
      { x: -100, y: 0, width: 10, height: 5000 },
      { width: 1000, height: 700 },
    );
    expect(bounds.x).toBe(12);
    expect(bounds.y).toBe(44);
    expect(bounds.width).toBe(MIN_FLOATING_WIDTH);
    expect(bounds.height).toBeLessThanOrEqual(MAX_FLOATING_HEIGHT);
  });

  it('moves, reorders, undocks, hides, and restores panels cleanly', () => {
    let layout = createDefaultWorkspaceLayout();
    expect(getPanelsInDock(layout, 'left')).toEqual(['explorer', 'search']);

    layout = reorderPanelInDock(layout, 'search', 'prev');
    expect(getPanelsInDock(layout, 'left')).toEqual(['search', 'explorer']);

    layout = movePanelToDock(layout, 'ai-chat', 'right');
    expect(getPanelsInDock(layout, 'right')).toEqual(['ai-chat']);
    expect(layout.activeRightPanel).toBe('ai-chat');

    layout = movePanelToDock(layout, 'ai-chat', 'floating', {
      x: 180,
      y: 110,
      width: 400,
      height: 360,
    });
    expect(layout.panels['ai-chat'].dock).toBe('floating');
    expect(layout.activeRightPanel).toBeNull();

    layout = updateFloatingPanelBounds(
      layout,
      'ai-chat',
      { x: 220, width: 460 },
      { width: 1280, height: 800 },
    );
    expect(layout.panels['ai-chat'].floating?.x).toBe(220);
    expect(layout.panels['ai-chat'].floating?.width).toBe(460);

    layout = movePanelToDock(layout, 'ai-chat', 'hidden');
    expect(layout.panels['ai-chat'].dock).toBe('hidden');

    layout = restorePanelToDefaultOrFocus(layout, 'ai-chat');
    expect(layout.panels['ai-chat'].dock).toBe('right');
    expect(layout.activeRightPanel).toBe('ai-chat');
  });

  it('recovers deterministically from corrupt saved layout payloads and unknown panel IDs', () => {
    const corrupt = {
      panels: {
        explorer: { dock: 'outer-space', order: 99 },
        git: { dock: 'left', order: 0 },
        terminal: { dock: 'floating', order: 0, floating: { x: -999, y: -50, width: 5, height: 9000 } },
      },
      leftWidth: 9999,
      rightWidth: 1,
      bottomHeight: -200,
      activeLeftPanel: 'git',
      activeRightPanel: 'terminal',
      activeBottomPanel: 'unknown',
    } as unknown as Parameters<typeof normalizeWorkspaceLayout>[0];

    const repaired = normalizeWorkspaceLayout(corrupt);
    expect(Object.keys(repaired.panels)).toEqual(['explorer', 'search', 'ai-chat', 'terminal']);
    expect(repaired.panels.explorer.dock).toBe('left');
    expect(repaired.leftWidth).toBe(MAX_LEFT_DOCK_WIDTH);
    expect(repaired.rightWidth).toBe(MIN_RIGHT_DOCK_WIDTH);
    expect(repaired.bottomHeight).toBe(DEFAULT_BOTTOM_DOCK_HEIGHT);
    expect(repaired.activeLeftPanel).toBe('explorer');
    expect(repaired.activeRightPanel).toBeNull();
    expect(repaired.panels.terminal.floating?.width).toBe(MIN_FLOATING_WIDTH);
    expect(repaired.panels.terminal.floating?.height).toBe(MAX_FLOATING_HEIGHT);
  });
});
