import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampReceiptZoom,
  formatZoomPercent,
  nextReceiptRotation,
  RECEIPT_ZOOM_MAX,
  RECEIPT_ZOOM_MIN,
  RECEIPT_ZOOM_STEP,
  stepReceiptZoom,
  toggleReceiptZoom,
} from './receiptPreview';

test('clampReceiptZoom bounds values between min and max', () => {
  assert.equal(clampReceiptZoom(0.2), RECEIPT_ZOOM_MIN);
  assert.equal(clampReceiptZoom(1.5), 1.5);
  assert.equal(clampReceiptZoom(10), RECEIPT_ZOOM_MAX);
  assert.equal(clampReceiptZoom(Number.NaN), RECEIPT_ZOOM_MIN);
});

test('stepReceiptZoom increments and decrements cleanly', () => {
  assert.equal(stepReceiptZoom(1, RECEIPT_ZOOM_STEP), 1.5);
  assert.equal(stepReceiptZoom(1.5, RECEIPT_ZOOM_STEP), 2);
  assert.equal(stepReceiptZoom(1, -RECEIPT_ZOOM_STEP), 1);
  assert.equal(stepReceiptZoom(3, RECEIPT_ZOOM_STEP), 3);
});

test('toggleReceiptZoom switches between 1x and 2x', () => {
  assert.equal(toggleReceiptZoom(1), 2);
  assert.equal(toggleReceiptZoom(1.5), 1);
  assert.equal(toggleReceiptZoom(2), 1);
});

test('nextReceiptRotation cycles through 0, 90, 180, 270', () => {
  assert.equal(nextReceiptRotation(0), 90);
  assert.equal(nextReceiptRotation(90), 180);
  assert.equal(nextReceiptRotation(180), 270);
  assert.equal(nextReceiptRotation(270), 0);
});

test('formatZoomPercent formats zoom multiplier as percentage', () => {
  assert.equal(formatZoomPercent(1), '100%');
  assert.equal(formatZoomPercent(1.5), '150%');
  assert.equal(formatZoomPercent(3), '300%');
});
