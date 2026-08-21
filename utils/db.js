import { createClient } from '@supabase/supabase-js';
import { RATE_LIMITS, getRateLimitStatusUser } from './rates.js';
import dotenv from 'dotenv';
dotenv.config();

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const supabase = createClient(supabaseUrl, supabaseKey);

/**
 * Check database connection health
 * @returns {Promise<{isHealthy: boolean, error?: string, responseTime?: number}>}
 */
export async function checkDatabaseHealth() {
  console.log('[DB-Health] Checking database connection...');
  try {
    const startTime = Date.now();
    const { error } = await supabase
      .from('user_profiles')
      .select('id')
      .limit(1);
    
    const responseTime = Date.now() - startTime;
    
    if (error) {
      console.error('[DB-Health] Database health check failed:', error.message);
      return { isHealthy: false, error: error.message, responseTime };
    }
    
    console.log(`[DB-Health] Database connection healthy (${responseTime}ms)`);
    return { isHealthy: true, responseTime };
  } catch (error) {
    console.error('[DB-Health] Database health check error:', error.message);
    return { isHealthy: false, error: error.message };
  }
}

export async function getVerificationBatch(taskTag, batchSize, gracePeriod) {
  const useRateLimits = RATE_LIMITS[taskTag].user && RATE_LIMITS[taskTag].app;

  // This is to take into account user rate limits blocking app rate limits (Rate Limited User Buffer)
  const rluBuffer = useRateLimits ? Math.ceil(RATE_LIMITS[taskTag].app / RATE_LIMITS[taskTag].user) - 1 : 0;

  try {
    const { data: users, error: userError } = await supabase
      .rpc('get_users_to_verify', { p_task_tag: taskTag, p_limit: batchSize + rluBuffer });

    if (userError) {
      console.error('Error fetching users to verify:', userError);
      return {};
    }

    if (!users || users.length === 0) {
      console.log(`No users found needing verification: ${taskTag}`);
      return {};
    }

    // Filter out users that are rate limited
    let batchNumber = 1;
    const verificationPromises = users.map(async user => {
      if (batchNumber > batchSize) return null;
      if (useRateLimits && getRateLimitStatusUser(taskTag, user.user_id).isLimited) return null;

      batchNumber++;

      const result = await supabase
        .rpc('get_user_verifications', {
          p_user_id: user.user_id,
          p_task_tag: taskTag
        });

      if (result.error) return null;

      return {
        userId: user.user_id,
        verifications: result.data || []
      };
    });

    const verificationResults = await Promise.all(verificationPromises);

    // Filter out verifications that are not old enough to be verified and users that have no verifications
    return verificationResults
      .filter(result => result !== null)
      .reduce((acc, { userId, verifications }) => {
        const filteredVerifications = verifications.filter(v => {
          const updatedAt = new Date(v.updated_at);
          return updatedAt <= new Date(Date.now() - gracePeriod);
        });

        if (filteredVerifications.length > 0) {
          acc[userId] = filteredVerifications;
        }

        return acc;
      }, {});
  } catch (error) {
    console.error('Error in getVerificationBatch:', error);
    return {};
  }
}

export async function updateVerificationStatus(verification_id, status) {
  const { data: currentVerification, error: fetchError } = await supabase
    .from('task_verifications')
    .select('attempts')
    .eq('id', verification_id)
    .single();

  if (fetchError) {
    console.error(`Error fetching current attempts for ${verification_id}:`, fetchError);
    return;
  }

  let attempts = (currentVerification.attempts || 0) + 1;
  if (status === 'verifying') attempts--;

  const { error } = await supabase
    .from('task_verifications')
    .update({
      status,
      attempts,
      updated_at: new Date().toISOString()
    })
    .eq('id', verification_id);

  if (error) {
    console.error(`Error updating verification status of ${verification_id}:`, error);
  }
}

/**
 * Returns a list of post IDs to track for retweeter caching.
 * Fetches active retweet tasks and extracts tweet IDs from their criteria.
 * @returns {Promise<string[]>}
 */
export async function get_retweet_ids() {
  try {
    const { data, error } = await supabase
      .from('tasks')
      .select('criteria')
      .eq('task_tag', 'retweet')
      .eq('is_active', true);

    if (error) {
      console.error('Error fetching retweet tasks:', error.message);
      return [];
    }

    if (!data) {
      return [];
    }

    return data
      .map(task => task.criteria?.tweet_id)
      .filter(id => id); // Filters out null/undefined values
  } catch (error) {
    console.error('Error in get_retweet_ids:', error.message);
    return [];
  }
}