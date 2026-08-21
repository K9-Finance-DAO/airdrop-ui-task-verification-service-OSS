import { getVerificationBatch } from './db.js';
import { processVerifications } from './processor.js';
import { getRateLimitStatusApp } from './rates.js';
import { TIME } from './constants.js';

const WORKER_CONFIG = {
  like: {
    interval: TIME.ONE_MINUTE,
    gracePeriod: TIME.ONE_MINUTE
    // gracePeriod: 0
  },
  follow: {
    interval: TIME.ONE_MINUTE,
    gracePeriod: TIME.ONE_MINUTE
    // gracePeriod: 0
  },
  post: {
    interval: TIME.ONE_MINUTE,
    gracePeriod: TIME.ONE_MINUTE
  },
  retweet: {
    interval: TIME.ONE_MINUTE,
    gracePeriod: TIME.ONE_MINUTE
  },
  retweet_cache: {
    interval: TIME.FIFTEEN_MINUTES,
    gracePeriod: 0
  }
};

class WorkerPool {
  constructor(taskTag, processorFunction) {
    this.taskTag = taskTag;
    this.processorFunction = processorFunction;
    this.isRunning = false;
    this.intervalId = null;
    this.config = WORKER_CONFIG[taskTag];
    this.healthStatus = {
      isRunning: false,
      lastProcessedTime: null,
      lastProcessedCount: 0,
      totalProcessed: 0,
      lastError: null,
      consecutiveErrors: 0,
      rateLimited: false,
      rateLimitStartTime: null
    };
    this.healthCallback = null;
    
    if (!this.config) {
      throw new Error(`No configuration found for task type: ${taskTag}`);
    }
  }

  setHealthCallback(callback) {
    this.healthCallback = callback;
  }

  updateHealth(updates) {
    this.healthStatus = { ...this.healthStatus, ...updates };
    if (this.healthCallback) {
      this.healthCallback(this.taskTag, this.healthStatus);
    }
  }

  async processTask() {
    console.log(`[WorkerPool-${this.taskTag}] Starting verification cycle at ${new Date().toISOString()}`);
    this.updateHealth({ lastProcessedTime: new Date().toISOString() });
    const appRateLimitStatus = getRateLimitStatusApp(this.taskTag);
    
    try {
      if (appRateLimitStatus.isLimited) {
        console.log(`[WorkerPool-${this.taskTag}] Rate limit reached - Remaining: ${appRateLimitStatus.remaining}, Reset at: ${new Date(appRateLimitStatus.resetTime).toISOString()}`);
        console.log(`[WorkerPool-${this.taskTag}] Skipping verification cycle due to rate limit`);
        
        // Track when rate limiting started
        if (!this.healthStatus.rateLimited) {
          this.updateHealth({ 
            rateLimited: true,
            rateLimitStartTime: new Date().toISOString()
          });
        } else {
          // Just update that we're still rate limited
          this.updateHealth({ rateLimited: true });
        }
        return;
      }
      
      // Clear rate limit status when no longer limited
      this.updateHealth({ 
        rateLimited: false,
        rateLimitStartTime: null
      });

      console.log(`[WorkerPool-${this.taskTag}] Rate limit status - Remaining: ${appRateLimitStatus.remaining}/${appRateLimitStatus.limit}`);
      console.log(`[WorkerPool-${this.taskTag}] Fetching verification batch with grace period: ${this.config.gracePeriod}ms`);
      
      const verifications = await getVerificationBatch(
        this.taskTag,
        appRateLimitStatus.remaining,
        this.config.gracePeriod
      );

      const verificationCount = Object.keys(verifications).length;
      
      if (verificationCount > 0) {
        console.log(`[WorkerPool-${this.taskTag}] Found ${verificationCount} verifications to process`);
        const startTime = Date.now();
        await processVerifications(verifications, this.processorFunction);
        const processingTime = Date.now() - startTime;
        console.log(`[WorkerPool-${this.taskTag}] Completed processing ${verificationCount} verifications in ${processingTime}ms`);
        this.updateHealth({
          lastProcessedCount: verificationCount,
          totalProcessed: this.healthStatus.totalProcessed + verificationCount,
          lastError: null,
          consecutiveErrors: 0
        });
      } else {
        console.log(`[WorkerPool-${this.taskTag}] No verifications found in this cycle`);
        this.updateHealth({ lastProcessedCount: 0 });
      }
    } catch (error) {
      console.error(`[WorkerPool-${this.taskTag}] Error during verification cycle:`, error.message);
      console.error(`[WorkerPool-${this.taskTag}] Stack trace:`, error.stack);
      this.updateHealth({
        lastError: error.message,
        consecutiveErrors: this.healthStatus.consecutiveErrors + 1
      });
    }
    
    console.log(`[WorkerPool-${this.taskTag}] Verification cycle completed`);
  }

  start() {
    if (this.isRunning) {
      console.warn(`[WorkerPool-${this.taskTag}] Already running, skipping start`);
      return;
    }

    console.log(`[WorkerPool-${this.taskTag}] Starting with interval: ${this.config.interval}ms`);
    this.isRunning = true;
    this.updateHealth({ isRunning: true });
    
    // Run immediately on start
    console.log(`[WorkerPool-${this.taskTag}] Running initial verification cycle`);
    this.processTask();
    
    // Then set up interval
    this.intervalId = setInterval(() => {
      this.processTask();
    }, this.config.interval);
    console.log(`[WorkerPool-${this.taskTag}] Scheduled to run every ${this.config.interval / 1000} seconds`);
  }

  stop() {
    if (!this.isRunning) {
      console.log(`[WorkerPool-${this.taskTag}] Already stopped`);
      return;
    }

    console.log(`[WorkerPool-${this.taskTag}] Stopping...`);
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
      console.log(`[WorkerPool-${this.taskTag}] Interval cleared`);
    }
    this.isRunning = false;
    this.updateHealth({ isRunning: false });
    console.log(`[WorkerPool-${this.taskTag}] Stopped successfully`);
  }
}

export class WorkerPoolManager {
  constructor() {
    this.pools = new Map();
    // Parse stagger delay from environment variable (default to 5 seconds)
    this.staggerDelayMs = parseInt(process.env.WORKER_POOL_STAGGER_DELAY_MS) || 5000;
    console.log(`[WorkerPoolManager] Stagger delay configured: ${this.staggerDelayMs}ms`);
    this.healthCallback = null;
  }

  setHealthCallback(callback) {
    this.healthCallback = callback;
    // Update all existing pools with the callback
    for (const pool of this.pools.values()) {
      pool.setHealthCallback(callback);
    }
  }

  addWorkerPool(taskTag, processorFunction) {
    if (this.pools.has(taskTag)) {
      throw new Error(`Worker pool for ${taskTag} already exists`);
    }

    console.log(`[WorkerPoolManager] Creating worker pool for task type: ${taskTag}`);
    const pool = new WorkerPool(taskTag, processorFunction);
    
    // Set health callback if one exists
    if (this.healthCallback) {
      pool.setHealthCallback(this.healthCallback);
    }
    
    this.pools.set(taskTag, pool);
    console.log(`[WorkerPoolManager] Worker pool created for ${taskTag} with config:`, WORKER_CONFIG[taskTag]);
    return pool;
  }

  async startAll() {
    console.log(`[WorkerPoolManager] Starting all ${this.pools.size} worker pools with stagger delay: ${this.staggerDelayMs}ms`);
    
    let delayIndex = 0;
    for (const [taskTag, pool] of this.pools.entries()) {
      const startDelay = delayIndex * this.staggerDelayMs;
      
      if (startDelay > 0) {
        console.log(`[WorkerPoolManager] Scheduling pool '${taskTag}' to start in ${startDelay}ms`);
        setTimeout(() => {
          console.log(`[WorkerPoolManager] Starting staggered pool: ${taskTag}`);
          pool.start();
        }, startDelay);
      } else {
        console.log(`[WorkerPoolManager] Starting pool immediately: ${taskTag}`);
        pool.start();
      }
      
      delayIndex++;
    }
    
    const totalStartupTime = (this.pools.size - 1) * this.staggerDelayMs;
    console.log(`[WorkerPoolManager] All worker pools scheduled to start over ${totalStartupTime}ms`);
  }

  stopAll() {
    console.log(`[WorkerPoolManager] Stopping all ${this.pools.size} worker pools`);
    for (const [taskTag, pool] of this.pools.entries()) {
      console.log(`[WorkerPoolManager] Stopping pool: ${taskTag}`);
      pool.stop();
    }
    console.log(`[WorkerPoolManager] All worker pools stopped`);
  }

  getPool(taskTag) {
    return this.pools.get(taskTag);
  }
} 