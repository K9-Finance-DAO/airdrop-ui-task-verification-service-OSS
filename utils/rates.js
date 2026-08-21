import { TIME } from './constants.js';

// console.log('[RateLimit] Rate limit module initialized');

const userRateLimitRecords = new Map();
const appRateLimitRecords = new Map();

export const RATE_LIMITS = {
  like: {
    user: 5,
    app: 5,
    window: TIME.FIFTEEN_MINUTES
  },
  follow: {
    user: 2,
    app: 5,
    window: TIME.TEN_MINUTES
  },
  post: {
    user: 5,
    app: 10,
    window: TIME.FIFTEEN_MINUTES
  },
  retweet: {
    user: 20,
    app: 20,
    window: TIME.FIVE_MINUTES
  },
  retweet_cache: {
    app: 5, // 5 requests per 15 minutes (app-wide)
    window: TIME.FIFTEEN_MINUTES
  }
};

// console.log('[RateLimit] Rate limit configuration:', JSON.stringify(RATE_LIMITS, null, 2));

/**
 * Creates a new rate limit entry
 * @returns {Object} New rate limit entry
 */
function createRateLimitEntry(taskTag) {
  const resetAt = Date.now() + (RATE_LIMITS[taskTag].window ?? 0);
  console.log(`[RateLimit] Creating new rate limit entry for task '${taskTag}' - Reset at: ${new Date(resetAt).toISOString()}`);
  return {
    count: 0,
    resetAt: resetAt
  };
}

/**
 * Checks if a rate limit entry is expired
 * @param {Object} entry Rate limit entry to check
 * @returns {boolean} True if expired
 */
function isExpired(entry) {
  return Date.now() > entry.resetAt;
}

/**
 * Gets the current rate limit entry for a key, creating a new one if needed
 * @param {Map} limitMap The rate limit map to use
 * @param {string} key The key to look up
 * @param {string} [taskTag] The task tag to use
 * @returns {Object} The rate limit entry
 */
function getRateLimitEntry(limitMap, key, taskTag) {
  let entry = limitMap.get(key);

  if (!entry || isExpired(entry)) {
    if (entry && isExpired(entry)) {
      console.log(`[RateLimit] Rate limit entry for '${key}' expired. Previous count: ${entry.count}`);
    } else {
      console.log(`[RateLimit] No existing rate limit entry for '${key}', creating new one`);
    }
    entry = createRateLimitEntry(taskTag);
    limitMap.set(key, entry);
  }

  return entry;
}

/**
 * Increments the rate limit counters for a user and app
 * @param {string} taskTag The type of task being performed (like, follow, post)
 * @param {string} userId The user ID performing the operation
 * @returns {Object} Object containing isLimited flag and remaining counts
 */
export function incrementRateLimitEntry(taskTag, userId) {
  console.log(`[RateLimit-Increment] Checking rate limits for task '${taskTag}', user '${userId}'`);
  
  if (!RATE_LIMITS[taskTag]) {
    console.error(`[RateLimit-Increment] Unknown task type: ${taskTag}`);
    throw new Error(`Unknown task type: ${taskTag}`);
  }

  const userEntry = getRateLimitEntry(userRateLimitRecords, `${taskTag}:${userId}`, taskTag);
  const userLimited = userEntry.count >= RATE_LIMITS[taskTag].user;
  console.log(`[RateLimit-Increment] User rate limit - Count: ${userEntry.count}/${RATE_LIMITS[taskTag].user}, Limited: ${userLimited}`);

  const appEntry = getRateLimitEntry(appRateLimitRecords, taskTag, taskTag);
  const appLimited = appEntry.count >= RATE_LIMITS[taskTag].app;
  console.log(`[RateLimit-Increment] App rate limit - Count: ${appEntry.count}/${RATE_LIMITS[taskTag].app}, Limited: ${appLimited}`);

  if (!userLimited && !appLimited) {
    userEntry.count++;
    appEntry.count++;
    console.log(`[RateLimit-Increment] Incremented counts - User: ${userEntry.count}, App: ${appEntry.count}`);
  } else {
    console.log(`[RateLimit-Increment] Rate limit reached, not incrementing. User limited: ${userLimited}, App limited: ${appLimited}`);
  }

  const result = {
    isLimited: userLimited || appLimited,
    remaining: Math.min(
      Math.max(0, RATE_LIMITS[taskTag].user - userEntry.count),
      Math.max(0, RATE_LIMITS[taskTag].app - appEntry.count)
    ),
    limit: Math.min(RATE_LIMITS[taskTag].user, RATE_LIMITS[taskTag].app),
    resetTime: Math.min(userEntry.resetAt, appEntry.resetAt),
    userRemaining: Math.max(0, RATE_LIMITS[taskTag].user - userEntry.count),
    appRemaining: Math.max(0, RATE_LIMITS[taskTag].app - appEntry.count),
    userResetsAt: userEntry.resetAt,
    appResetsAt: appEntry.resetAt
  };
  
  console.log(`[RateLimit-Increment] Result - Limited: ${result.isLimited}, Remaining: ${result.remaining}, Reset: ${new Date(result.resetTime).toISOString()}`);
  return result;
}

/**
 * Increments the rate limit counters for app
 * @param {string} taskTag The type of task being performed (like, follow, post)
 * @returns {Object} Object containing isLimited flag and remaining counts
 */
export function incrementRateLimitEntryApp(taskTag) {
  if (!RATE_LIMITS[taskTag]) {
    throw new Error(`Unknown task type: ${taskTag}`);
  }

  const appEntry = getRateLimitEntry(appRateLimitRecords, taskTag, taskTag);
  const appLimited = appEntry.count >= RATE_LIMITS[taskTag].app;

  if (!appLimited) {
    appEntry.count++;
  }

  return {
    isLimited: appLimited,
    remaining: Math.max(0, RATE_LIMITS[taskTag].app - appEntry.count),
    resetsAt: appEntry.resetAt
  };
}

/**
 * Increments the rate limit counters for user
 * @param {string} taskTag The type of task being performed (like, follow, post)
 * @returns {Object} Object containing isLimited flag and remaining counts
 */
export function incrementRateLimitEntryUser(taskTag, userId) {
  if (!RATE_LIMITS[taskTag]) {
    throw new Error(`Unknown task type: ${taskTag}`);
  }

  const userEntry = getRateLimitEntry(userRateLimitRecords, `${taskTag}:${userId}`, taskTag);
  const userLimited = userEntry.count >= RATE_LIMITS[taskTag].user;

  if (!userLimited) {
    userEntry.count++;
  }

  return {
    isLimited: userLimited,
    remaining: Math.max(0, RATE_LIMITS[taskTag].user - userEntry.count),
    resetsAt: userEntry.resetAt
  };
}
 
/**
 * Gets the current rate limit status without modifying counters
 * @param {string} taskTag The type of task to check
 * @param {string} userId The user ID to check
 * @returns {Object} Current rate limit status
 */
export function getRateLimitStatus(taskTag, userId) {
  if (!RATE_LIMITS[taskTag]) {
    throw new Error(`Unknown task type: ${taskTag}`);
  }

  const userEntry = getRateLimitEntry(userRateLimitRecords, `${taskTag}:${userId}`, taskTag);
  const userLimited = userEntry.count >= RATE_LIMITS[taskTag].user;

  const appEntry = getRateLimitEntry(appRateLimitRecords, taskTag, taskTag);
  const appLimited = appEntry.count >= RATE_LIMITS[taskTag].app;

  return {
    user: {
      isLimited: userLimited,
      remaining: Math.max(0, RATE_LIMITS[taskTag].user - userEntry.count),
      resetsAt: userEntry.resetAt
    },
    app: {
      isLimited: appLimited,
      remaining: Math.max(0, RATE_LIMITS[taskTag].app - appEntry.count),
      resetsAt: appEntry.resetAt
    }
  };
}

/**
 * Gets just the application-level rate limit status without modifying counters
 * @param {string} taskTag The type of task to check
 * @returns {Object} Current app rate limit status
 */
export function getRateLimitStatusApp(taskTag) {
  console.log(`[RateLimit-StatusApp] Checking app rate limit status for task '${taskTag}'`);
  
  if (!RATE_LIMITS[taskTag]) {
    console.error(`[RateLimit-StatusApp] Unknown task type: ${taskTag}`);
    throw new Error(`Unknown task type: ${taskTag}`);
  }

  const appEntry = getRateLimitEntry(appRateLimitRecords, taskTag, taskTag);
  const appLimited = appEntry.count >= RATE_LIMITS[taskTag].app;
  
  const result = {
    isLimited: appLimited,
    remaining: Math.max(0, RATE_LIMITS[taskTag].app - appEntry.count),
    limit: RATE_LIMITS[taskTag].app,
    resetTime: appEntry.resetAt,
    resetsAt: appEntry.resetAt
  };
  
  console.log(`[RateLimit-StatusApp] Task '${taskTag}' - Count: ${appEntry.count}/${RATE_LIMITS[taskTag].app}, Limited: ${appLimited}, Remaining: ${result.remaining}`);
  return result;
}

/**
 * Gets just the user-level rate limit status without modifying counters
 * @param {string} taskTag The type of task to check
 * @returns {Object} Current user rate limit status
 */
export function getRateLimitStatusUser(taskTag, userId) {
  console.log(`[RateLimit-StatusUser] Checking user rate limit status for task '${taskTag}', user '${userId}'`);
  
  if (!RATE_LIMITS[taskTag]) {
    console.error(`[RateLimit-StatusUser] Unknown task type: ${taskTag}`);
    throw new Error(`Unknown task type: ${taskTag}`);
  }

  const userEntry = getRateLimitEntry(userRateLimitRecords, `${taskTag}:${userId}`, taskTag);
  const userLimited = userEntry.count >= RATE_LIMITS[taskTag].user;
  
  const result = {
    isLimited: userLimited,
    remaining: Math.max(0, RATE_LIMITS[taskTag].user - userEntry.count),
    limit: RATE_LIMITS[taskTag].user,
    resetTime: userEntry.resetAt,
    resetsAt: userEntry.resetAt
  };
  
  console.log(`[RateLimit-StatusUser] Task '${taskTag}', User '${userId}' - Count: ${userEntry.count}/${RATE_LIMITS[taskTag].user}, Limited: ${userLimited}, Remaining: ${result.remaining}`);
  return result;
}