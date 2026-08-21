import dotenv from 'dotenv';
dotenv.config();
import { processLikeVerifications, processFollowVerifications, processPostVerifications, processRetweetVerifications } from './utils/processor.js';
import { WorkerPoolManager } from './utils/worker-pool.js';
import { TASK_TAGS } from './utils/constants.js';
import { HealthCheckServer } from './utils/health-check.js';
import { checkDatabaseHealth, get_retweet_ids } from './utils/db.js';
import { updateRetweeterCache, getRetweeterCache } from './utils/retweeter-cache.js';
import { RATE_LIMITS } from './utils/rates.js';
import { TIME } from './utils/constants.js';
import { fetchRetweetersForPost } from './utils/x.js';
import { loadCache } from './utils/retweeter-cache.js';

// Main worker loop
async function main() {
  console.log('[Worker] Task verification service starting...');
  console.log(`[Worker] Environment: ${process.env.NODE_ENV || 'production'}`);
  console.log(`[Worker] Process ID: ${process.pid}`);
  console.log(`[Worker] Node.js Version: ${process.version}`);
  console.log(`[Worker] Timestamp: ${new Date().toISOString()}`);

  const workerManager = new WorkerPoolManager();
  console.log('[Worker] WorkerPoolManager instance created');

  // Initialize health check server
  const healthPort = parseInt(process.env.HEALTH_CHECK_PORT) || 8080;
  const healthServer = new HealthCheckServer(healthPort);
  console.log('[Worker] HealthCheckServer instance created');

  // Set up health callback
  workerManager.setHealthCallback((poolName, status) => {
    healthServer.updatePoolStatus(poolName, status);
  });

  // Start health check server
  healthServer.start();

  // Initialize worker pools for each task type
  console.log('[Worker] Initializing worker pools for task types...');

  workerManager.addWorkerPool(TASK_TAGS.RETWEET, processRetweetVerifications);
  console.log(`[Worker] Added worker pool for ${TASK_TAGS.RETWEET} verifications`);

  // workerManager.addWorkerPool(TASK_TAGS.LIKE, processLikeVerifications);
  // console.log(`[Worker] Added worker pool for ${TASK_TAGS.LIKE} verifications`);

  workerManager.addWorkerPool(TASK_TAGS.FOLLOW, processFollowVerifications);
  console.log(`[Worker] Added worker pool for ${TASK_TAGS.FOLLOW} verifications`);

  workerManager.addWorkerPool(TASK_TAGS.POST, processPostVerifications);
  console.log(`[Worker] Added worker pool for ${TASK_TAGS.POST} verifications`);

  console.log('[Worker] All worker pools initialized successfully');

  // Check database connection
  const dbHealth = await checkDatabaseHealth();
  healthServer.updateDatabaseStatus(dbHealth.isHealthy);

  if (!dbHealth.isHealthy) {
    console.error('[Worker] Database connection is not healthy, but continuing...');
  }

  // Start retweeter cache update cycle
  console.log('[Worker] Initializing retweeter cache...');
  await updateRetweeterCache()

  console.log('[Worker] Scheduling retweeter cache updates...');
  // Schedule retweeter cache updates every 16 minutes
  setInterval(async () => {
    console.log('[Worker] Running retweeter cache update cycle...');
    updateRetweeterCache();
  }, RATE_LIMITS.retweet_cache.window + TIME.ONE_MINUTE);

  // Start all worker pools
  console.log('[Worker] Starting all worker pools...');
  workerManager.startAll();
  console.log('[Worker] All worker pools started successfully');
  console.log('[Worker] Task verification service is now running');

  // Handle graceful shutdown
  process.on('SIGTERM', () => {
    console.log('[Worker] SIGTERM signal received');
    console.log('[Worker] Initiating graceful shutdown...');
    healthServer.setStatus('stopping');
    console.log('[Worker] Stopping all worker pools...');
    workerManager.stopAll();
    console.log('[Worker] All worker pools stopped');
    console.log('[Worker] Stopping health check server...');
    healthServer.stop();
    console.log('[Worker] Exiting process...');
    process.exit(0);
  });

  process.on('SIGINT', () => {
    console.log('[Worker] SIGINT signal received (Ctrl+C)');
    console.log('[Worker] Initiating graceful shutdown...');
    healthServer.setStatus('stopping');
    console.log('[Worker] Stopping all worker pools...');
    workerManager.stopAll();
    console.log('[Worker] All worker pools stopped');
    console.log('[Worker] Stopping health check server...');
    healthServer.stop();
    console.log('[Worker] Exiting process...');
    process.exit(0);
  });

  // Handle uncaught exceptions
  process.on('uncaughtException', (error) => {
    console.error('[Worker] FATAL: Uncaught exception detected');
    console.error('[Worker] Error message:', error.message);
    console.error('[Worker] Stack trace:', error.stack);
    console.error('[Worker] Forcing process termination...');
    process.exit(1);
  });

  // Handle unhandled promise rejections
  process.on('unhandledRejection', (reason, promise) => {
    console.error('[Worker] FATAL: Unhandled promise rejection detected');
    console.error('[Worker] Promise:', promise);
    console.error('[Worker] Rejection reason:', reason);
  });
}

main().catch(error => {
  console.error('[Worker] FATAL: Failed to start task verification service');
  console.error('[Worker] Error message:', error.message);
  console.error('[Worker] Stack trace:', error.stack);
  console.error('[Worker] Exiting with error code 1');
  process.exit(1);
});
