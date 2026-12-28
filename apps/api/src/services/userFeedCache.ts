import type { HomeFeedResponse, SearchCollectionCandidate } from "@musound/shared";
import { LRUCache } from "lru-cache";

const HOME_FEED_CACHE_MAX_ITEMS = 200;
const HOME_FEED_CACHE_TTL_MS = 3 * 60 * 1000;
const HOME_ALBUMS_CACHE_MAX_ITEMS = 200;
const HOME_ALBUMS_CACHE_TTL_MS = 5 * 60 * 1000;

export interface UserFeedCache {
  getHomeFeed(userId: string, limit: number): HomeFeedResponse | undefined;
  setHomeFeed(userId: string, limit: number, feed: HomeFeedResponse): void;
  getHomeAlbums(userId: string): SearchCollectionCandidate[] | undefined;
  setHomeAlbums(userId: string, albums: SearchCollectionCandidate[]): void;
  invalidateUser(userId: string): void;
}

export function createUserFeedCache(): UserFeedCache {
  const homeFeedCache = new LRUCache<string, HomeFeedResponse>({
    max: HOME_FEED_CACHE_MAX_ITEMS,
    ttl: HOME_FEED_CACHE_TTL_MS,
  });
  const homeAlbumsCache = new LRUCache<string, SearchCollectionCandidate[]>({
    max: HOME_ALBUMS_CACHE_MAX_ITEMS,
    ttl: HOME_ALBUMS_CACHE_TTL_MS,
  });

  return {
    getHomeFeed(userId, limit) {
      return homeFeedCache.get(`${userId}:${limit}`);
    },
    setHomeFeed(userId, limit, feed) {
      homeFeedCache.set(`${userId}:${limit}`, feed);
    },
    getHomeAlbums(userId) {
      return homeAlbumsCache.get(userId);
    },
    setHomeAlbums(userId, albums) {
      homeAlbumsCache.set(userId, albums);
    },
    invalidateUser(userId) {
      const prefix = `${userId}:`;
      for (const key of homeFeedCache.keys()) {
        if (key.startsWith(prefix)) {
          homeFeedCache.delete(key);
        }
      }
      homeAlbumsCache.delete(userId);
    },
  };
}
