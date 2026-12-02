(() => {
  const nativeStorage = window.localStorage;
  const storageApi = "/api/storage";
  const excludedKeys = new Set(["good_etc_rpg_save_v1"]);
  const useRemoteStorage =
    location.protocol === "http:" || location.protocol === "https:";
  let items = {};
  let remotePath = "";
  let remoteReady = false;
  let fullSyncNeeded = false;
  let flushTimer = 0;
  const pendingChanges = new Map();
  const locallyModifiedKeys = new Set();

  function readNativeItems() {
    const next = {};
    try {
      Object.keys(nativeStorage).forEach((key) => {
        if (!excludedKeys.has(key)) next[key] = nativeStorage.getItem(key);
      });
    } catch {
      // Keep the in-memory store empty if localStorage is unavailable.
    }
    return next;
  }

  function writeNativeKey(key, value) {
    if (excludedKeys.has(key)) return;
    try {
      if (value === null) {
        nativeStorage.removeItem(key);
      } else {
        nativeStorage.setItem(key, String(value));
      }
    } catch {
      // The remote store remains authoritative for EXE/server runs.
    }
  }

  function hasPendingWork() {
    return fullSyncNeeded || pendingChanges.size > 0;
  }

  function buildFlushPayload() {
    if (fullSyncNeeded || pendingChanges.size > 1) {
      return JSON.stringify({ items });
    }
    const [key, value] = pendingChanges.entries().next().value;
    return JSON.stringify({ key, value });
  }

  function postItems(useBeacon = false) {
    if (!remoteReady || !hasPendingWork()) return;
    const body = buildFlushPayload();
    const prevFull = fullSyncNeeded;
    const prevChanges = new Map(pendingChanges);
    fullSyncNeeded = false;
    pendingChanges.clear();

    if (useBeacon && navigator.sendBeacon) {
      const ok = navigator.sendBeacon(
        storageApi,
        new Blob([body], { type: "application/json" }),
      );
      if (ok) return;
    }

    if (window.fetch) {
      fetch(storageApi, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        keepalive: useBeacon,
      })
        .then((res) => {
          if (!res.ok) throw new Error("storage sync failed");
        })
        .catch(() => {
          if (prevFull) fullSyncNeeded = true;
          prevChanges.forEach((v, k) => {
            if (!pendingChanges.has(k)) pendingChanges.set(k, v);
          });
        });
    }
  }

  function scheduleFlush() {
    if (!remoteReady) return;
    window.clearTimeout(flushTimer);
    flushTimer = window.setTimeout(() => postItems(false), 250);
  }

  function markKeyDirty(key, value) {
    locallyModifiedKeys.add(key);
    pendingChanges.set(key, value);
    scheduleFlush();
  }

  function loadRemoteItemsAsync() {
    if (!useRemoteStorage || !window.fetch) return;
    const controller =
      typeof AbortController !== "undefined" ? new AbortController() : null;
    const timeoutId = controller
      ? window.setTimeout(() => controller.abort(), 2500)
      : 0;

    fetch(storageApi, {
      method: "GET",
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal: controller ? controller.signal : undefined,
    })
      .then((res) => {
        if (!res.ok) return null;
        const type = res.headers.get("content-type") || "";
        if (!type.includes("json")) return null;
        return res.json();
      })
      .then((payload) => {
        if (!payload || typeof payload !== "object" || !payload.ok) return;
        const remoteItems =
          payload.items && typeof payload.items === "object"
            ? payload.items
            : {};
        const changedKeys = [];
        let hasUnsyncedLocal = false;

        Object.entries(remoteItems).forEach(([key, value]) => {
          if (excludedKeys.has(key) || value == null) return;
          if (locallyModifiedKeys.has(key)) return;
          const nextValue = String(value);
          if (items[key] !== nextValue) {
            items[key] = nextValue;
            writeNativeKey(key, nextValue);
            changedKeys.push(key);
          }
        });

        Object.keys(items).forEach((key) => {
          if (
            !excludedKeys.has(key) &&
            !Object.prototype.hasOwnProperty.call(remoteItems, key)
          ) {
            hasUnsyncedLocal = true;
          }
        });

        remotePath = payload.path || "";
        remoteReady = true;

        if (hasUnsyncedLocal) {
          fullSyncNeeded = true;
          scheduleFlush();
        } else if (hasPendingWork()) {
          scheduleFlush();
        }

        if (changedKeys.length) {
          window.dispatchEvent(
            new CustomEvent("goodetc:storage-synced", {
              detail: { changedKeys, path: remotePath },
            }),
          );
        }
      })
      .catch(() => {
        remoteReady = false;
      })
      .finally(() => {
        if (timeoutId) window.clearTimeout(timeoutId);
      });
  }

  items = readNativeItems();
  loadRemoteItemsAsync();

  const storage = {
    get length() {
      return Object.keys(items).length;
    },
    get remotePath() {
      return remotePath;
    },
    get remoteReady() {
      return remoteReady;
    },
    getItem(key) {
      key = String(key);
      return Object.prototype.hasOwnProperty.call(items, key)
        ? items[key]
        : null;
    },
    setItem(key, value) {
      key = String(key);
      const next = String(value);
      if (excludedKeys.has(key)) {
        try {
          nativeStorage.setItem(key, next);
        } catch {
          // The dedicated RPG save API remains the EXE/server persistence path.
        }
        return;
      }
      if (items[key] === next) return;
      items[key] = next;
      writeNativeKey(key, next);
      markKeyDirty(key, next);
    },
    removeItem(key) {
      key = String(key);
      if (excludedKeys.has(key)) {
        try {
          nativeStorage.removeItem(key);
        } catch {
          // Ignore local fallback cleanup failures.
        }
        return;
      }
      if (!Object.prototype.hasOwnProperty.call(items, key)) return;
      delete items[key];
      writeNativeKey(key, null);
      markKeyDirty(key, null);
    },
    clear() {
      items = {};
      pendingChanges.clear();
      fullSyncNeeded = true;
      try {
        nativeStorage.clear();
      } catch {
        // Ignore local fallback cleanup failures.
      }
      scheduleFlush();
    },
    key(index) {
      return Object.keys(items)[Number(index)] || null;
    },
    keys() {
      return Object.keys(items);
    },
    flush() {
      postItems(true);
    },
  };

  window.addEventListener("pagehide", () => storage.flush());
  window.goodEtcStorage = storage;
})();
