import { createClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';
import axios from 'axios';
import { getRetweeterCache } from './retweeter-cache.js';
dotenv.config();

export async function refreshXToken(user_id) {
  console.log(`[X-RefreshToken] Starting token refresh for user: ${user_id}`);

  // Use service role key to access the database directly
  const supabase = createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY
  );

  // Get the refresh token for the user
  console.log(`[X-RefreshToken] Fetching refresh token from database for user: ${user_id}`);
  const { data, error } = await supabase
    .from('user_profiles')
    .select('x_refresh_token')
    .eq('id', user_id)
    .single();

  if (error || !data?.x_refresh_token) {
    console.error(`[X-RefreshToken] No refresh token found for user ${user_id}. Error: ${error?.message || 'No token in data'}`);
    throw new Error('No refresh token found for user');
  }

  console.log(`[X-RefreshToken] Refresh token retrieved successfully for user: ${user_id}`)

  try {
    // Request a new access token
    console.log(`[X-RefreshToken] Requesting new access token from Twitter API for user: ${user_id}`);
    const tokenResponse = await axios.post('https://api.twitter.com/2/oauth2/token',
      new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: data.x_refresh_token,
        client_id: process.env.TWITTER_CLIENT_ID,
      }).toString(),
      {
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'Authorization': `Basic ${Buffer.from(`${process.env.TWITTER_CLIENT_ID}:${process.env.TWITTER_CLIENT_SECRET}`).toString('base64')}`,
        },
      }
    );

    const { access_token, refresh_token, expires_in } = tokenResponse.data;
    const expiresAt = new Date(Date.now() + expires_in * 1000).toISOString();

    console.log(`[X-RefreshToken] New token received for user ${user_id}. Expires at: ${expiresAt}`);

    // Update the tokens in the database
    console.log(`[X-RefreshToken] Updating tokens in database for user: ${user_id}`);
    const { error: updateError } = await supabase
      .from('user_profiles')
      .update({
        x_access_token: access_token,
        x_refresh_token: refresh_token,
        x_token_expires_at: expiresAt,
      })
      .eq('id', user_id);

    if (updateError) {
      console.error(`[X-RefreshToken] Failed to update tokens in database for user ${user_id}: ${updateError.message}`);
      throw updateError;
    }

    console.log(`[X-RefreshToken] Token refresh completed successfully for user: ${user_id}`);
    return access_token;
  } catch (error) {
    console.error(`[X-RefreshToken] Token refresh failed for user ${user_id}:`, error.response?.data || error.message);
    console.error(`[X-RefreshToken] Error details:`, {
      status: error.response?.status,
      statusText: error.response?.statusText,
      data: error.response?.data
    });

    // Update the X variables for the user in the database
    console.log(`[X-RefreshToken] Updating tokens in database for user: ${user_id}`);
    const { error: updateError } = await supabase
      .from('user_profiles')
      .update({
        x_access_token: null,
        x_refresh_token: null,
        x_token_expires_at: null,
        x_id: null,
        x_handle: null,
        x_avatar_url: null,
      })
      .eq('id', user_id);

    if (updateError) {
      console.error(`[X-RefreshToken] Failed to update X variables in database for user ${user_id}: ${updateError.message}`);
    }

    throw new Error('Failed to refresh token');
  }
}

export async function getValidXToken(user_id) {
  console.log(`[X-GetValidToken] Checking token validity for user: ${user_id}`);

  // Get the user's current token information
  const supabase = createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY
  );

  console.log(`[X-GetValidToken] Fetching token information from database for user: ${user_id}`);
  const { data, error } = await supabase
    .from('user_profiles')
    .select('id, x_access_token, x_token_expires_at')
    .eq('id', user_id)
    .single();

  if (error || !data?.x_access_token) {
    console.error(`[X-GetValidToken] X not connected for user ${user_id}. Error: ${error?.message || 'No access token'}`);
    throw new Error('X not connected for this user');
  }

  // Check if token is expired
  const now = new Date();
  const expiresAt = new Date(data.x_token_expires_at);
  const timeUntilExpiry = expiresAt.getTime() - now.getTime();
  const minutesUntilExpiry = Math.floor(timeUntilExpiry / 60000);

  console.log(`[X-GetValidToken] Token for user ${user_id} expires at: ${expiresAt.toISOString()} (${minutesUntilExpiry} minutes from now)`);

  // If token expires in less than 5 minutes, refresh it
  if (expiresAt <= new Date(now.getTime() + 5 * 60 * 1000)) {
    console.log(`[X-GetValidToken] Token expiring soon (${minutesUntilExpiry} minutes), refreshing for user: ${user_id}`);
    return await refreshXToken(data.id); // CHECKPOINT
  }

  console.log(`[X-GetValidToken] Token still valid for user: ${user_id}`);
  return data.x_access_token;
}

export async function verifyLikes(user_id, tweet_ids) {
  console.log(`[X-VerifyLikes] Starting like verification for user ${user_id} with ${tweet_ids.length} tweets`);
  console.log(`[X-VerifyLikes] Tweet IDs: ${tweet_ids.join(', ')}`);

  const supabase = createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY
  );

  console.log(`[X-VerifyLikes] Fetching X user ID for user: ${user_id}`);
  const { data: user_data, error: user_error } = await supabase
    .from('user_profiles')
    .select('x_id')
    .eq('id', user_id)
    .single();

  if (user_error || !user_data?.x_id) {
    console.error(`[X-VerifyLikes] Could not determine X user ID for user ${user_id}. Error: ${user_error?.message || 'No x_id in data'}`);
    throw new Error('Could not determine X user ID'); // CHECKPOINT - no x account connected
  }

  console.log(`[X-VerifyLikes] Found X user ID: ${user_data.x_id} for user: ${user_id}`);

  const likedTweetsUrl = `https://api.twitter.com/2/users/${user_data.x_id}/liked_tweets`;

  const queryParams = new URLSearchParams({
    'max_results': '50', // TODO: Make this dynamic as necessary
    'tweet.fields': 'id,text,created_at,author_id',
    'expansions': 'author_id',
    'user.fields': 'username,name,profile_image_url'
  });

  try {
    // TODO: Handle the case for an expired refresh token
    console.log(`[X-VerifyLikes] Getting valid access token for user: ${user_id}`);
    const accessToken = await getValidXToken(user_id); // CHECKPOINT - bad refresh token

    console.log(`[X-VerifyLikes] Fetching liked tweets from X API for user: ${user_id}`);
    console.log(`[X-VerifyLikes] API URL: ${likedTweetsUrl}?${queryParams}`);

    const response = await axios.get(`${likedTweetsUrl}?${queryParams}`, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    }); // CHECKPOINT - Suspended account

    console.log(`[X-VerifyLikes] API response received. Status: ${response.status}`);

    const likedTweets = response.data.data || [];
    console.log(`[X-VerifyLikes] Found ${likedTweets.length} liked tweets for user: ${user_id}`);

    const results = [];
    for (const tweet_id of tweet_ids) {
      const isLiked = likedTweets.some(tweet => tweet.id === tweet_id);
      console.log(`[X-VerifyLikes] Tweet ${tweet_id} liked status: ${isLiked}`);
      results.push({
        success: isLiked,
        error: isLiked ? null : 'Like not found'
      });
    }

    const successCount = results.filter(r => r.success).length;
    console.log(`[X-VerifyLikes] Verification complete for user ${user_id}: ${successCount}/${results.length} tweets liked`);

    return results;
  } catch (error) {
    console.error(`[X-VerifyLikes] Failed to fetch liked tweets for user ${user_id}:`, error.response?.data || error.message);
    console.error(`[X-VerifyLikes] Error details:`, {
      status: error.response?.status,
      statusText: error.response?.statusText,
      data: error.response?.data
    });
    return [];
  }
}

export async function verifyPosts(user_id, verificationData) {
  console.log(`[X-VerifyPosts] Starting post verification for user ${user_id} with ${verificationData.length} verifications`);

  const supabase = createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY
  );

  console.log(`[X-VerifyPosts] Fetching X user ID for user: ${user_id}`);
  const { data: user_data, error: user_error } = await supabase
    .from('user_profiles')
    .select('x_id')
    .eq('id', user_id)
    .single();

  if (user_error || !user_data?.x_id) {
    console.error(`[X-VerifyPosts] Could not determine X user ID for user ${user_id}. Error: ${user_error?.message || 'No x_id in data'}`);
    throw new Error('Could not determine X user ID');
  }

  console.log(`[X-VerifyPosts] Found X user ID: ${user_data.x_id} for user: ${user_id}`);

  const userPostsUrl = `https://api.twitter.com/2/users/${user_data.x_id}/tweets`;

  const queryParams = new URLSearchParams({
    'max_results': '20', // TODO: Make this dynamic as necessary
    'tweet.fields': 'id,text,created_at',
    'start_time': '2025-04-01T00:00:00Z' // Only get posts since April 1st, 2025
  });

  try {
    // TODO: Handle the case for an expired refresh token
    console.log(`[X-VerifyPosts] Getting valid access token for user: ${user_id}`);
    const accessToken = await getValidXToken(user_id);

    console.log(`[X-VerifyPosts] Fetching user posts from X API for user: ${user_id}`);
    console.log(`[X-VerifyPosts] API URL: ${userPostsUrl}?${queryParams}`);

    const response = await axios.get(`${userPostsUrl}?${queryParams}`, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    });

    console.log(`[X-VerifyPosts] API response received. Status: ${response.status}`);

    // TODO: Ensure that there is some error handling for bad requests

    const userPosts = response.data.data || [];
    console.log(`[X-VerifyPosts] Found ${userPosts.length} posts for user: ${user_id}`);
    const usedPostIds = new Set();

    const results = verificationData.map(({ verification_id, criteria }) => {
      const keywords = criteria.key_word || [];
      const key_phrases = criteria.key_phrase || [];

      console.log(`[X-VerifyPosts] Checking verification ${verification_id} - Keywords: ${keywords.join(', ')}, Phrases: ${key_phrases.join(', ')}`);

      // Find a matching post that hasn't been used
      for (const post of userPosts) {
        if (usedPostIds.has(post.id)) continue;

        const postText = post.text.toLowerCase();
        const allKeywordsMatch = keywords.every(kw => postText.includes(kw.toLowerCase()));
        const allPhrasesMatch = key_phrases.every(ph => postText.includes(ph.toLowerCase()));

        if (allKeywordsMatch && allPhrasesMatch) {
          // Mark post as used
          usedPostIds.add(post.id);
          console.log(`[X-VerifyPosts] Verification ${verification_id} matched with post ${post.id}`);
          return { id: verification_id, success: true, error: null };
        }
      }

      console.log(`[X-VerifyPosts] Verification ${verification_id} - no matching post found`);
      return { id: verification_id, success: false, error: 'No matching post found' };
    });

    const successCount = results.filter(r => r.success).length;
    console.log(`[X-VerifyPosts] Verification complete for user ${user_id}: ${successCount}/${results.length} posts matched`);

    return results;
  } catch (error) {
    console.error(`[X-VerifyPosts] Failed to fetch user posts for user ${user_id}:`, error.response?.data || error.message);
    console.error(`[X-VerifyPosts] Error details:`, {
      status: error.response?.status,
      statusText: error.response?.statusText,
      data: error.response?.data
    });
    return [];
  }
}

export async function verifyFollows(user_id, verificationData) {
  console.log(`[X-VerifyFollows] Starting follow verification for user ${user_id} with ${verificationData.length} verifications`);
  const handles = verificationData.map(v => v.user_handle).join(', ');
  console.log(`[X-VerifyFollows] Handles to verify: ${handles}`);

  const supabase = createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY
  );

  // Get user's X ID
  console.log(`[X-VerifyFollows] Fetching X handle for user: ${user_id}`);
  const { data: user_data, error: user_error } = await supabase
    .from('user_profiles')
    .select('x_handle')
    .eq('id', user_id)
    .single();

  if (user_error || !user_data?.x_handle) {
    console.error(`[X-VerifyFollows] Could not determine X handle for user ${user_id}. Error: ${user_error?.message || 'No x_handle in data'}`);
    throw new Error('Could not determine X user handle');
  }

  console.log(`[X-VerifyFollows] Found X handle: ${user_data.x_handle} for user: ${user_id}`);

  const followersUrl = `https://api.twitterapi.io/twitter/user/followings`;

  const requiredHandles = new Set(verificationData.map(v => v.user_handle.toLowerCase()))
  console.log(`[X-VerifyFollows] Required handles to find: ${Array.from(requiredHandles).join(', ')}`);
  const foundHandles = new Set();
  let cursor = -1;
  let pageCount = 0;

  // TODO: Determine if we can specify the order of the followings returned to help with rate limiting
  try {
    do {
      pageCount++;
      const params = new URLSearchParams({
        'userName': user_data.x_handle,
        'cursor': cursor
      });

      console.log(`[X-VerifyFollows] Fetching followings page ${pageCount} for user: ${user_data.x_handle}`);

      console.log(`[X-VerifyFollows] API URL: ${followersUrl}?${params}`);
      const response = await axios.get(`${followersUrl}?${params}`, {
        headers: {
          'X-API-KEY': process.env.TWITTER_API_DOT_IO_API_KEY,
          'Content-Type': 'application/json',
        }
      });

      console.log(`[X-VerifyFollows] API response received. Status: ${response.status}`);

      if (response.data.has_next_page) cursor = response.data.next_cursor;
      else cursor = undefined;

      const followings = response.data.followings || [];
      console.log(`[X-VerifyFollows] Page ${pageCount} contains ${followings.length} followings`);

      for (const following of followings) {
        const handle = following.screen_name.toLowerCase();
        if (requiredHandles.has(handle)) {
          foundHandles.add(handle);
          console.log(`[X-VerifyFollows] Found required handle: ${handle}`);
        }
      }

      console.log(`[X-VerifyFollows] Found ${foundHandles.size}/${requiredHandles.size} required handles so far`);

      // If all required handles have been found, stop the loop prematurely
      if (foundHandles.size === requiredHandles.size) {
        console.log(`[X-VerifyFollows] All required handles found, stopping pagination`);
        cursor = null;
      }

    } while (cursor)

    console.log(`[X-VerifyFollows] Follow check completed after ${pageCount} pages`);
    console.log(`[X-VerifyFollows] Final found handles: ${Array.from(foundHandles).join(', ')}`);

    const results = verificationData.map(v => {
      const isFollowing = foundHandles.has(v.user_handle.toLowerCase());
      console.log(`[X-VerifyFollows] Handle ${v.user_handle} follow status: ${isFollowing}`);
      return {
        id: v.verification_id,
        success: isFollowing,
        error: isFollowing ? null : 'Follow not found'
      }
    })

    const successCount = results.filter(r => r.success).length;
    console.log(`[X-VerifyFollows] Verification complete for user ${user_id}: ${successCount}/${results.length} follows verified`);

    return results;
  } catch (error) {
    console.error(`[X-VerifyFollows] Failed to fetch user followings for user ${user_id}:`, error.response?.data || error.message);
    console.error(`[X-VerifyFollows] Error details:`, {
      status: error.response?.status,
      statusText: error.response?.statusText,
      data: error.response?.data
    });
    return [];
  }
}

/**
 * Fetches retweeters for a given post ID from the X API, supports pagination.
 * @param {string} postId - The post ID to fetch retweeters for.
 * @param {string|null} [paginationToken] - The pagination token for the next page, if any.
 * @returns {Promise<{retweeterIds: string[], nextCursor: string|null, isComplete: boolean}>}
 */
export async function fetchRetweetersForPost(postId, paginationToken = null) {
  const endpoint = `https://api.twitter.com/2/tweets/${postId}/retweeted_by`;
  const params = new URLSearchParams({
    'max_results': '100', // X API max per page
  });
  if (paginationToken) params.append('pagination_token', paginationToken);

  // TODO: Use app-level bearer token or appropriate auth
  const accessToken = process.env.TWITTER_BEARER_TOKEN;
  if (!accessToken) throw new Error('Missing TWITTER_BEARER_TOKEN in environment');

  try {
    const response = await axios.get(`${endpoint}?${params}`, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    });
    const users = response.data.data || [];
    const retweeterIds = users.map(u => u.id);
    const nextCursor = response.data.meta?.next_token || null;
    const isComplete = !nextCursor;
    return { retweeterIds, nextCursor, isComplete };
  } catch (error) {
    console.error(`[X-FetchRetweeters] Failed for post ${postId}:`, error.response?.data || error.message);
    throw error;
  }
}

export async function verifyRetweets(user_id, tweet_ids) {
  console.log(`[X-VerifyRetweets] Starting retweet verification for user ${user_id} with ${tweet_ids.length} tweets`);
  console.log(`[X-VerifyRetweets] Tweet IDs: ${tweet_ids.join(', ')}`);

  const supabase = createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY
  );

  console.log(`[X-VerifyRetweets] Fetching X user ID for user: ${user_id}`);
  const { data: user_data, error: user_error } = await supabase
    .from('user_profiles')
    .select('x_id')
    .eq('id', user_id)
    .single();

  if (user_error || !user_data?.x_id) {
    console.error(`[X-VerifyRetweets] Could not determine X user ID for user ${user_id}. Error: ${user_error?.message || 'No x_id in data'}`);
    throw new Error('Could not determine X user ID'); // CHECKPOINT - no x account connected
  }

  console.log(`[X-VerifyRetweets] Found X user ID: ${user_data.x_id} for user: ${user_id}`);

  try {
    const retweeterCache = await getRetweeterCache()
    console.log(`[X-VerifyRetweets] Retweeter cache loaded successfully`);

    const results = [];
    for (const tweet_id of tweet_ids) {
      const isRetweeted = retweeterCache.get(tweet_id)?.retweeterIds.includes(user_data.x_id);
      console.log(`[X-VerifyRetweets] Tweet ${tweet_id} retweeted status for user ${user_id}: ${isRetweeted}`);
      results.push({
        success: isRetweeted,
        error: isRetweeted ? null : 'Retweet not found'
      });
    }

    const successCount = results.filter(r => r.success).length;
    console.log(`[X-VerifyRetweets] Verification complete for user ${user_id}: ${successCount}/${results.length} tweets liked`);

    return results;
  } catch (error) {
    console.error(`[X-VerifyRetweets] Failed to load retweeter cache:`, error.response?.data || error.message);
    console.error(`[X-VerifyRetweets] Error details:`, {
      status: error.response?.status,
      statusText: error.response?.statusText,
      data: error.response?.data
    });
    return [];
  }
}