const PANEL_WIDTH = 452;
const PANEL_HEIGHT = 334;
const GAP = 6;

// Both the editor caret and the memory textarea report viewport coordinates.
export function getReferencePanelPosition(anchor, bounds) {
  const width = Math.max(0, Math.min(PANEL_WIDTH, bounds.right - bounds.left));
  const above = anchor.top - GAP - bounds.top;
  const below = bounds.bottom - anchor.bottom - GAP;
  const openAbove = above >= PANEL_HEIGHT || above >= below;
  // On a very short screen, overlap part of the textarea rather than hiding the results.
  const availableHeight = Math.max(0, bounds.bottom - bounds.top);
  const height = Math.min(PANEL_HEIGHT, availableHeight, Math.max(184, openAbove ? above : below));
  const top = openAbove ? anchor.top - GAP - height : anchor.bottom + GAP;
  return {
    left: Math.max(bounds.left, Math.min(anchor.left, bounds.right - width)),
    top: Math.max(bounds.top, Math.min(top, bounds.bottom - height)),
    width,
    height,
  };
}
