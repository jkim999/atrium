/** What React Flow needs from the browser that jsdom lacks. Call once at the top of a test file. */
export function installFlowDomStubs(): void {
  class ResizeObserverStub {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
  class DOMMatrixReadOnlyStub {
    readonly m22: number;
    constructor(transform?: string) {
      const scale = transform?.match(/scale\(([\d.]+)\)/)?.[1];
      this.m22 = scale ? Number(scale) : 1;
    }
  }
  Object.assign(globalThis, { ResizeObserver: ResizeObserverStub, DOMMatrixReadOnly: DOMMatrixReadOnlyStub });
  Object.defineProperties(HTMLElement.prototype, {
    offsetWidth: { configurable: true, get: () => 176 },
    offsetHeight: { configurable: true, get: () => 56 },
  });
  // user-event's mousedown has a fixed null `view`, which d3-drag (inside React Flow) cannot start a
  // drag from. Tests click and type but never drag, so such a mousedown stops before it reaches d3.
  window.addEventListener('mousedown', (event) => {
    if (event.view === null) event.stopPropagation();
  }, true);
  Object.assign(SVGElement.prototype, { getBBox: () => ({ x: 0, y: 0, width: 0, height: 0 }) });
}
