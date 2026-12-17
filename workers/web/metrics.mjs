// Read-only D1 instrumentation. Never record SQL, bindings, URLs or identifiers.
export function createReadMetrics() {
  const metrics = { db_calls: 0, db_rows_read: 0, db_duration_ms: 0, db_metadata_complete: true };
  function track(method, result) {
    const meta = result?.meta;
    if (
      method === 'first' ||
      method === 'raw' ||
      !Number.isFinite(meta?.rows_read) ||
      !Number.isFinite(meta?.duration)
    )
      metrics.db_metadata_complete = false;
    if (Number.isFinite(meta?.rows_read)) metrics.db_rows_read += meta.rows_read;
    if (Number.isFinite(meta?.duration)) metrics.db_duration_ms += meta.duration;
  }
  function statement(s) {
    return new Proxy(s, {
      get(target, key) {
        const value = Reflect.get(target, key, target);
        if (typeof value !== 'function') return value;
        if (key === 'bind') return (...args) => statement(value.apply(target, args));
        if (['all', 'first', 'raw', 'run'].includes(key))
          return async (...args) => {
            metrics.db_calls++;
            try {
              const result = await value.apply(target, args);
              track(key, result);
              return result;
            } catch (e) {
              metrics.db_metadata_complete = false;
              throw e;
            }
          };
        return value.bind(target);
      },
    });
  }
  function wrap(db) {
    if (!db) return db;
    return new Proxy(db, {
      get(target, key) {
        const value = Reflect.get(target, key, target);
        if (typeof value !== 'function') return value;
        if (key === 'withSession') return (...args) => wrap(value.apply(target, args));
        if (key === 'prepare') return (...args) => statement(value.apply(target, args));
        if (key === 'batch')
          return async (...args) => {
            metrics.db_metadata_complete = false;
            return value.apply(target, args);
          };
        return value.bind(target);
      },
    });
  }
  return { metrics, wrap };
}
