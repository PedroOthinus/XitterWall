(() => {
  "use strict";
  const NS = (globalThis.__XBF_NS__ = globalThis.__XBF_NS__ || {});

  // Stub inicial (Checkpoint 1). Será substituído pela fila completa com rate-limit & circuit breaker no Checkpoint 3.
  function createLookupQueue() {
    return {
      captureRequestMeta: () => {},
      enqueue: () => false,
      getStatus: () => ({
        state: "standby",
        queued: 0,
        requestsInWindow: 0,
        maxPerWindow: 20,
        hasQueryId: false,
      }),
      resetCooldown: () => {},
    };
  }

  NS.createLookupQueue = createLookupQueue;
})();
