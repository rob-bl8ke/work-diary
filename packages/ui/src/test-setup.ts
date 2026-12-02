import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, beforeAll } from 'vitest';

afterEach(cleanup);

// The router updates React state on its own schedule; tests wait for the DOM with findBy*/waitFor.
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
});

// jsdom does no layout, so a virtualised list would see a 0px viewport and render nothing.
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, value: 600 });
  // Measured row height: a card is about this tall, so 1,000 of them overflow the 600px viewport.
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, value: 100 });
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, value: 800 });
});

// The virtualiser sizes itself from a ResizeObserver, which jsdom lacks: report once on observe.
beforeAll(() => {
  globalThis.ResizeObserver = class {
    constructor(private readonly callback: ResizeObserverCallback) {}
    observe(target: Element) {
      this.callback([{ target } as ResizeObserverEntry], this as unknown as ResizeObserver);
    }
    unobserve() {}
    disconnect() {}
  };
});

// The router scrolls to top on navigation; jsdom only logs "not implemented".
beforeAll(() => {
  window.scrollTo = () => {};
});
