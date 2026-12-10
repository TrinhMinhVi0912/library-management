const MAX_CACHED_READERS = 200;
const DEFAULT_TTL_MS = 5 * 60 * 1000; // 5 phút
const cache = new Map();

function get(readerId) {
  const key = String(readerId);
  const entry = cache.get(key);
  if (!entry) return null;
  if (entry.expiresAt && Date.now() > entry.expiresAt) {
    cache.delete(key);
    return null;
  }
  cache.delete(key);
  cache.set(key, entry);
  return entry.value;
}

function set(readerId, value, ttlMs = DEFAULT_TTL_MS) {
  const key = String(readerId);
  cache.delete(key);
  cache.set(key, {
    value,
    expiresAt: ttlMs > 0 ? Date.now() + ttlMs : 0,
  });
  if (cache.size > MAX_CACHED_READERS) {
    cache.delete(cache.keys().next().value);
  }
}

function clear(readerId) {
  if (readerId === undefined || readerId === null) {
    cache.clear();
    return;
  }
  cache.delete(String(readerId));
}

module.exports = { get, set, clear };
