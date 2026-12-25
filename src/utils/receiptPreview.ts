export const RECEIPT_ZOOM_MIN = 1;
export const RECEIPT_ZOOM_MAX = 3;
export const RECEIPT_ZOOM_STEP = 0.5;

export function clampReceiptZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return RECEIPT_ZOOM_MIN;
  const clamped = Math.min(RECEIPT_ZOOM_MAX, Math.max(RECEIPT_ZOOM_MIN, zoom));
  return Math.round(clamped * 100) / 100;
}

export function stepReceiptZoom(currentZoom: number, delta: number): number {
  return clampReceiptZoom((Number.isFinite(currentZoom) ? currentZoom : RECEIPT_ZOOM_MIN) + delta);
}

export function toggleReceiptZoom(currentZoom: number): number {
  return clampReceiptZoom(currentZoom) > RECEIPT_ZOOM_MIN ? RECEIPT_ZOOM_MIN : 2;
}

export function nextReceiptRotation(currentDegrees: number): number {
  const normalized = Number.isFinite(currentDegrees) ? Math.round(currentDegrees) : 0;
  return (((normalized + 90) % 360) + 360) % 360;
}

export function formatZoomPercent(zoom: number): string {
  return `${Math.round(clampReceiptZoom(zoom) * 100)}%`;
}
