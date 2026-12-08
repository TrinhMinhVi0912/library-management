const MAX_CACHED_READERS = 200;
const cache = new Map();

function get(readerId) {
  const key = String(readerId);
  const value = cache.get(key);
  if (!value) return null;
  cache.delete(key);
  cache.set(key, value);
  return value;
}

function set(readerId, value) {
  const key = String(readerId);
  cache.delete(key);
  cache.set(key, value);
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
