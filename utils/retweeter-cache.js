/**
 * Retweeter Cache Module
 * Maintains a persistent cache of retweeter IDs for each post ID, respecting X API rate limits.
 */
import { get_retweet_ids } from './db.js';
import { fetchRetweetersForPost } from './x.js';
import { TASK_TAGS, TIME } from './constants.js';
import { getRateLimitStatusApp, incrementRateLimitEntryApp } from './rates.js';
import { createClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';
dotenv.config();

// Type definition for cache entry
/**
 * @typedef {Object} RetweeterCacheEntry
 * @property {string} postId
 * @property {string[]} retweeterIds
 * @property {string|null} lastFetchedCursor
 * @property {Date} lastUpdated
 * @property {boolean} isComplete
 */

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

const inMemoryCache = new Map();

/**
 * Loads the cache for all post IDs
 * @returns {Promise<Map<string, RetweeterCacheEntry>>}
 */
export async function loadCache(postIds) {
  console.log('[RetweeterCache] Loading cache from Supabase...');
  const { data, error } = await supabase
    .from('retweeter_cache')
    .select('*');

  if (error) {
    console.error('[RetweeterCache] Error fetching retweet cache:', error.message);
    return new Map();
  }

  for (const entry of data) {
    inMemoryCache.set(entry.post_id, entry.data);
  }
  console.log(`[RetweeterCache] Loaded ${data.length} cache entries from Supabase.`);

  const incompleteEntries = Array.from(inMemoryCache.values()).filter(entry => postIds.includes(entry.postId)).filter(entry => !entry.isComplete);
  console.log(`[RetweeterCache] Incomplete entries count: ${incompleteEntries.length}`);

  if (incompleteEntries.length === 0) {
    for (const [_postId, entry] of inMemoryCache.entries()) {
      entry.isComplete = false;
      entry.lastFetchedCursor = null;
      saveCacheEntry(entry);
    }
    console.log('[RetweeterCache] All entries marked as incomplete and cursors reset.');
  }

  return inMemoryCache;
}

/**
 * Saves a cache entry
 * @param {RetweeterCacheEntry} entry
 */
async function saveCacheEntry(entry) {
  console.log(`[RetweeterCache] Saving cache entry for post ${entry.postId} (retweeters: ${entry.retweeterIds.length}, complete: ${entry.isComplete})`);
  const { error } = await supabase
    .from('retweeter_cache')
    .upsert({
      post_id: entry.postId,
      data: entry,
    }, {
      onConflict: 'post_id'
    });

  if (error) {
    console.error('[RetweeterCache] Error saving retweet cache:', error.message);
  } else {
    console.log(`[RetweeterCache] Cache entry for post ${entry.postId} saved successfully.`);
  }

  inMemoryCache.set(entry.postId, entry);
}

/**
 * Prioritizes post IDs for update: incomplete first, then least recently updated
 * @param {Map<string, RetweeterCacheEntry>} cache
 * @param {string[]} postIds
 * @returns {string[]} Sorted post IDs
 */
function prioritizePosts(cache, postIds) {
  const prioritized = postIds
    .map(postId => cache.get(postId) || {
      postId,
      isComplete: false,
      lastUpdated: new Date(0),
    })
    .sort((a, b) => {
      if (a.isComplete !== b.isComplete) return a.isComplete ? 1 : -1;
      // (improvement): can add additional sorting by switching lastFetched to nextCursor and doing an XOR
      return a.lastUpdated - b.lastUpdated;
    })
    .map(entry => entry.postId);
  console.log(`[RetweeterCache] Prioritized post IDs: ${prioritized.join(', ')}`);
  return prioritized;
}

/**
 * Runs one update cycle, updating up to 5 posts/pages per 15 minutes.
 */
export async function updateRetweeterCache() {
  console.log('[RetweeterCache] Starting update cycle...');
  const appRateLimit = getRateLimitStatusApp(TASK_TAGS.RETWEET_CACHE);
  if (appRateLimit.isLimited) {
    console.log(`[RetweeterCache] Rate limit reached. Next reset at ${new Date(appRateLimit.resetTime).toISOString()}`);
    return;
  }

  const postIds = await get_retweet_ids();
  console.log(`[RetweeterCache] Fetched ${postIds.length} post IDs for update.`);
  const cache = await loadCache(postIds);
  const queue = prioritizePosts(cache, postIds);
  let calls = 0;

  for (const postId of queue) {
    if (calls >= 5) break;
    const entry = cache.get(postId) || {
      postId,
      retweeterIds: [],
      lastFetchedCursor: null,
      lastUpdated: new Date(0),
      isComplete: false,
    };
    if (entry.isComplete) {
      console.log(`[RetweeterCache] Post ${postId} already complete, skipping.`);
      continue;
    }
    const rateLimit = incrementRateLimitEntryApp(TASK_TAGS.RETWEET_CACHE);
    if (rateLimit.isLimited) {
      console.log('[RetweeterCache] App rate limit reached during update cycle, breaking.');
      break;
    }
    try {
      do {
        console.log(`[RetweeterCache] Fetching retweeters for post ${postId} (cursor: ${entry.lastFetchedCursor})...`);
        const { retweeterIds, nextCursor, isComplete } = await fetchRetweetersForPost(postId, entry.lastFetchedCursor);
        entry.retweeterIds = Array.from(new Set([...entry.retweeterIds, ...retweeterIds]));
        entry.lastFetchedCursor = nextCursor;
        entry.isComplete = isComplete;
        entry.lastUpdated = new Date();
        await saveCacheEntry(entry);
        calls++;
        console.log(`[RetweeterCache] Updated post ${postId}: ${entry.retweeterIds.length} retweeters, complete: ${isComplete}`);
      } while (calls < 5 && !entry.isComplete)
    } catch (err) {
      console.error(`[RetweeterCache] Error updating post ${postId}:`, err.message);
      entry.lastUpdated = new Date();
      await saveCacheEntry(entry);
      console.log(`[RetweeterCache] Moved ${postId} to end of queue: ${entry.lastUpdated}`);
    }
  }

  if (calls === 0) {
    console.log('[RetweeterCache] No eligible posts to update or all complete.');
  } else {
    console.log(`[RetweeterCache] Update cycle complete. ${calls} post(s) updated.`);
  }
}

export async function getRetweeterCache() {
  console.log('[RetweeterCache] Returning in-memory cache.');
  return inMemoryCache;
}