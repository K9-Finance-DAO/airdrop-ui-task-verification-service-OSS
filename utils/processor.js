import { incrementRateLimitEntry } from './rates.js';
import { verifyLikes, verifyPosts, verifyFollows, verifyRetweets } from './x.js';
import { updateVerificationStatus } from './db.js';
import { TASK_TAGS } from './constants.js';

export async function processVerifications(userVerifications, processorFunction) {
  const totalUsers = Object.keys(userVerifications).length;
  console.log(`[Processor] Processing verifications for ${totalUsers} users`);

  let processedCount = 0;
  let successCount = 0;
  let failureCount = 0;

  for (const [userId, verifications] of Object.entries(userVerifications)) {
    console.log(`[Processor] Processing ${verifications.length} verifications for user: ${userId}`);

    try {
      const startTime = Date.now();
      const results = await processorFunction(userId, verifications);
      const processingTime = Date.now() - startTime;

      console.log(`[Processor] User ${userId} processing completed in ${processingTime}ms`);
      console.log(`[Processor] User ${userId} results: ${results.length} verifications processed`);

      for (const result of results) {
        const status = result.success ? 'completed' : 'failed';

        if (result.isRetweetTask && status === 'failed') {
          await updateVerificationStatus(result.id, 'verifying');
        } else {
          await updateVerificationStatus(result.id, status);
        }

        if (result.success) {
          successCount++;
        } else {
          failureCount++;
          if (result.error) {
            console.log(`[Processor] Verification ${result.id} failed: ${result.error} for verification: ${JSON.stringify(result)}`);
          }
        }
      }

      processedCount++;
    } catch (error) {
      console.error(`[Processor] Error processing verifications for user ${userId}. verifications: ${JSON.stringify(verifications)}`, error.message);
      console.error(`[Processor] Stack trace:`, error.stack);
    }
  }

  console.log(`[Processor] Batch processing completed - Users: ${processedCount}/${totalUsers}, Success: ${successCount}, Failed: ${failureCount}`);
}

////////////////////////////////////////////////////////////
// NOTE: The following methods are responsible for updating 
// the relevant usage records of their rate limits
////////////////////////////////////////////////////////////

export async function processLikeVerifications(userId, verifications) {
  console.log(`[Processor-Like] Processing ${verifications.length} like verifications for user ${userId}`);

  const tweetIds = verifications.map(v => v.criteria?.tweet_id);
  console.log(`[Processor-Like] Tweet IDs to verify: ${tweetIds.join(', ')}`);

  if (tweetIds.length === 0) {
    console.error(`[Processor-Like] No verifiable tweet IDs found for user ${userId}`);
    return [];
  }

  const rateLimit = incrementRateLimitEntry(TASK_TAGS.LIKE, userId);
  if (rateLimit.isLimited) {
    console.log(`[Processor-Like] User ${userId} rate limited - Remaining: ${rateLimit.remaining}, Reset: ${new Date(rateLimit.resetTime).toISOString()}`);
    return [];
  }

  console.log(`[Processor-Like] User ${userId} rate limit OK - Remaining: ${rateLimit.remaining}/${rateLimit.limit}`);

  console.log(`[Processor-Like] Calling X API to verify likes for user ${userId}`);
  const verificationResults = await verifyLikes(userId, tweetIds);

  if (verificationResults.length !== verifications.length) {
    console.error(`[Processor-Like] Verification results length mismatch for user ${userId}. Expected ${verifications.length}, got ${verificationResults.length}`);
    return verifications.map((v) => ({
      id: v.verification_id,
      success: false,
      error: 'No verification results'
    }));
  }

  const results = verifications.map((v, index) => ({
    id: v.verification_id,
    success: verificationResults[index].success,
    error: verificationResults[index].error
  }));

  const successCount = results.filter(r => r.success).length;
  console.log(`[Processor-Like] User ${userId} like verification results: ${successCount}/${results.length} successful`);

  return results;
}

export async function processPostVerifications(userId, verifications) {
  console.log(`[Processor-Post] Processing ${verifications.length} post verifications for user ${userId}`);

  const verificationData = verifications.map(v => ({
    verification_id: v.verification_id,
    criteria: v.criteria || {} // JSONB criteria from tasks table
  }));

  if (verificationData.length === 0) {
    console.error(`[Processor-Post] No verifiable criteria found for user ${userId}`);
    return [];
  }

  console.log(`[Processor-Post] Verification criteria prepared for ${verificationData.length} posts`);

  const rateLimit = incrementRateLimitEntry(TASK_TAGS.POST, userId);
  if (rateLimit.isLimited) {
    console.log(`[Processor-Post] User ${userId} rate limited - Remaining: ${rateLimit.remaining}, Reset: ${new Date(rateLimit.resetTime).toISOString()}`);
    return [];
  }

  console.log(`[Processor-Post] User ${userId} rate limit OK - Remaining: ${rateLimit.remaining}/${rateLimit.limit}`);

  console.log(`[Processor-Post] Calling X API to verify posts for user ${userId}`);
  const verificationResults = await verifyPosts(userId, verificationData);

  if (verificationResults.length !== verifications.length) {
    console.error(`[Processor-Post] Verification results length mismatch for user ${userId}. Expected ${verifications.length}, got ${verificationResults.length}`);
    return verifications.map((v) => ({
      id: v.verification_id,
      success: false,
      error: 'No verification results'
    }));
  }

  const successCount = verificationResults.filter(r => r.success).length;
  console.log(`[Processor-Post] User ${userId} post verification results: ${successCount}/${verificationResults.length} successful`);

  return verificationResults;
}

export async function processFollowVerifications(userId, verifications) {
  console.log(`[Processor-Follow] Processing ${verifications.length} follow verifications for user ${userId}`);

  const verificationData = verifications.map(v => ({
    verification_id: v.verification_id,
    user_handle: v.criteria?.user_handle?.replace(/^@/, '') || ''
  }));

  const handles = verificationData.map(v => v.user_handle).filter(h => h);
  console.log(`[Processor-Follow] User handles to verify: ${handles.join(', ')}`);

  if (verificationData.length === 0 || verificationData.some(v => !v.user_handle)) {
    console.error(`[Processor-Follow] Invalid or missing user handles for user ${userId}. verificationData: ${JSON.stringify(verificationData)}`);
    return [];
  }

  const rateLimit = incrementRateLimitEntry(TASK_TAGS.FOLLOW, userId);
  if (rateLimit.isLimited) {
    console.log(`[Processor-Follow] User ${userId} rate limited - Remaining: ${rateLimit.remaining}, Reset: ${new Date(rateLimit.resetTime).toISOString()}`);
    return [];
  }

  console.log(`[Processor-Follow] User ${userId} rate limit OK - Remaining: ${rateLimit.remaining}/${rateLimit.limit}`);

  console.log(`[Processor-Follow] Calling X API to verify follows for user ${userId}`);
  const verificationResults = await verifyFollows(userId, verificationData);

  if (verificationResults.length !== verifications.length) {
    console.error(`[Processor-Follow] Verification results length mismatch for user ${userId}. Expected ${verifications.length}, got ${verificationResults.length}`);
    return verifications.map((v) => ({
      id: v.verification_id,
      success: false,
      error: 'No verification results'
    }));
  }

  const successCount = verificationResults.filter(r => r.success).length;
  console.log(`[Processor-Follow] User ${userId} follow verification results: ${successCount}/${verificationResults.length} successful`);

  return verificationResults;
}

export async function processRetweetVerifications(userId, verifications) {
  console.log(`[Processor-Retweet] Processing ${verifications.length} retweet verifications for user ${userId}`);

  const tweetIds = verifications.map(v => v.criteria?.tweet_id);
  console.log(`[Processor-Retweet] Tweet IDs to verify: ${tweetIds.join(', ')}`);

  if (tweetIds.length === 0) {
    console.error(`[Processor-Retweet] No verifiable tweet IDs found for user ${userId}`);
    return [];
  }

  const rateLimit = incrementRateLimitEntry(TASK_TAGS.RETWEET, userId);
  if (rateLimit.isLimited) {
    console.log(`[Processor-Retweet] User ${userId} rate limited - Remaining: ${rateLimit.remaining}, Reset: ${new Date(rateLimit.resetTime).toISOString()}`);
    return [];
  }

  console.log(`[Processor-Retweet] User ${userId} rate limit OK - Remaining: ${rateLimit.remaining}/${rateLimit.limit}`);

  console.log(`[Processor-Retweet] Checking retweet cache for user ${userId}`);
  const verificationResults = await verifyRetweets(userId, tweetIds);

  if (verificationResults.length !== verifications.length) {
    console.error(`[Processor-Retweet] Verification results length mismatch for user ${userId}. Expected ${verifications.length}, got ${verificationResults.length}`);
    return verifications.map((v) => ({
      id: v.verification_id,
      success: false,
      error: 'No verification results'
    }));
  }

  const results = verifications.map((v, index) => ({
    id: v.verification_id,
    success: verificationResults[index].success,
    error: verificationResults[index].error,
    isRetweetTask: true
  }));

  const successfulResults = results.filter(r => r.success);
  const successCount = successfulResults.length;
  console.log(`[Processor-Retweet] User ${userId} retweet verification results: ${successCount}/${results.length} successful`);

  // return successfulResults;
  return results;
}