import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

if (typeof window !== 'undefined') {
  Object.defineProperty(window, 'scrollTo', {
    value: vi.fn(),
    writable: true,
    configurable: true,
  });

  if (typeof window.PointerEvent === 'undefined') {
    class JsdomPointerEvent extends window.MouseEvent {
      readonly pointerId: number;
      constructor(type: string, params: PointerEventInit = {}) {
        super(type, params);
        this.pointerId = params.pointerId ?? 1;
      }
    }
    Object.defineProperty(window, 'PointerEvent', {
      value: JsdomPointerEvent,
      writable: true,
      configurable: true,
    });
  }
}

afterEach(() => {
  cleanup();
});
