import NodeCache from 'node-cache';

// Standard TTL: 5 minutes (300 seconds)
// checkperiod: 60 seconds (garbage collection check)
const cache = new NodeCache({ stdTTL: 300, checkperiod: 60, useClones: false });

/**
 * CacheService provides a standardized in-memory caching layer across
 * middleware and controllers, including wildcard/prefix invalidation.
 */
export const CacheService = {
  get: <T>(key: string): T | undefined => {
    return cache.get<T>(key);
  },

  set: (key: string, value: any, ttl?: number) => {
    cache.set(key, value, ttl ?? 300);
  },

  /**
   * Delete one or more keys. Supports trailing wildcard `*` (e.g. `clinics:*`).
   */
  del: (keyOrKeys: string | string[]) => {
    const patterns = Array.isArray(keyOrKeys) ? keyOrKeys : [keyOrKeys];
    const keysToDelete: string[] = [];
    const allKeys = cache.keys();

    for (const pattern of patterns) {
      if (pattern.endsWith('*')) {
        const prefix = pattern.slice(0, -1);
        for (const k of allKeys) {
          if (k.startsWith(prefix)) keysToDelete.push(k);
        }
      } else {
        keysToDelete.push(pattern);
      }
    }

    if (keysToDelete.length > 0) {
      cache.del(keysToDelete);
    }
  },

  /**
   * Delete all cached entries whose key starts with `prefix`.
   */
  delByPrefix: (prefix: string) => {
    const matching = cache.keys().filter((k) => k.startsWith(prefix));
    if (matching.length > 0) {
      cache.del(matching);
    }
  },

  flush: () => {
    cache.flushAll();
  },

  /**
   * Invalidate cached session/profile data for a specific user (or all users).
   */
  invalidateUser: (userId?: string) => {
    if (userId) {
      cache.del(`auth:user:${userId}`);
    } else {
      CacheService.delByPrefix('auth:user:');
    }
  },

  /**
   * Invalidate cached role permissions for a specific role (or all roles).
   */
  invalidateRolePermissions: (role?: string) => {
    if (role) {
      cache.del(`auth:role:${role}`);
    } else {
      CacheService.delByPrefix('auth:role:');
    }
  },

  /**
   * Helper to either return cached data or fetch it, cache it, and return it.
   */
  async getOrSet<T>(key: string, fetchFn: () => Promise<T>, ttl?: number): Promise<T> {
    const cached = cache.get<T>(key);
    if (cached !== undefined) {
      return cached;
    }

    const freshData = await fetchFn();
    cache.set(key, freshData, ttl ?? 300);
    return freshData;
  }
};
