const REQUIRED_METHODS = ['connect', 'all', 'get', 'run', 'transaction', 'close'];

/**
 * Creates the thin Database seam wrapping any SQLite or SQL Server adapter.
 * Business routes depend only on this narrow interface, enabling in-memory seam testing.
 */
export function createDatabase(adapter) {
  if (!adapter || typeof adapter !== 'object') {
    throw new TypeError('[DB] createDatabase(adapter) requires an adapter object.');
  }
  for (const method of REQUIRED_METHODS) {
    if (typeof adapter[method] !== 'function') {
      throw new TypeError(`[DB] Database adapter must implement ${method}().`);
    }
  }
  if (!adapter.client) {
    throw new TypeError('[DB] Database adapter must declare a client identifier.');
  }

  let connected = false;

  function ensureConnected() {
    if (!connected) {
      throw new Error(`[DB] Database adapter (${adapter.client}) is not connected. Call connect() first.`);
    }
  }

  return {
    get client() {
      return adapter.client;
    },

    get connected() {
      return connected;
    },

    async connect() {
      await adapter.connect();
      connected = true;
      return adapter.client;
    },

    async all(sql, params = []) {
      ensureConnected();
      return adapter.all(sql, params);
    },

    async get(sql, params = []) {
      ensureConnected();
      return adapter.get(sql, params);
    },

    async run(sql, params = []) {
      ensureConnected();
      return adapter.run(sql, params);
    },

    async transaction(fn) {
      ensureConnected();
      if (typeof fn !== 'function') {
        throw new TypeError('[DB] transaction(fn) requires a callback function.');
      }
      return adapter.transaction(fn);
    },

    async health() {
      ensureConnected();
      if (typeof adapter.health === 'function') {
        return adapter.health();
      }
      await adapter.get('SELECT 1 AS ok', []);
      return { ok: true, client: adapter.client };
    },

    async close() {
      try {
        await adapter.close();
      } finally {
        connected = false;
      }
    }
  };
}
