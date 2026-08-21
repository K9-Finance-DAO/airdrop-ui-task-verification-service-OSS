# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
# Install dependencies
npm install

# Run the task verification service
node worker.js
```

## Architecture Overview

This is a task verification service that checks whether users have completed specific tasks on X (Twitter), such as:
- Following specific accounts
- Liking specific tweets
- Posting tweets with required keywords/phrases

### Key Components

1. **Worker System**
   - `worker.js`: Main entry point that initializes and runs the worker pools
   - `utils/worker-pool.js`: Manages worker pools for different verification tasks
   - Workers periodically process verification batches based on configured intervals

2. **Task Processing**
   - `utils/processor.js`: Contains task-specific verification processors
   - `utils/x.js`: API clients for interacting with X (Twitter) API
   - Processes different types of verifications (likes, follows, posts)

3. **Rate Limiting**
   - `utils/rates.js`: In-memory rate limit management
   - Tracks both user-level and application-level rate limits
   - Prevents API abuse and ensures compliance with X API limits

4. **Database Layer**
   - `utils/db.js`: Supabase database client
   - Fetches verification batches and updates verification statuses

5. **Constants**
   - `utils/constants.js`: Defines task tags and time constants

### Data Flow

1. Worker pools fetch batches of tasks to verify via `getVerificationBatch()`
2. Rate limits are checked at both user and application level
3. Appropriate verification functions are called based on task type
4. Results are posted back to the database via `updateVerificationStatus()`

### Authentication

- Uses OAuth with refresh tokens to maintain X API access
- Automatically refreshes tokens as needed

## Database Structure

The service interacts with a Supabase database with the following key tables:
- `user_profiles`: Stores user information and X authentication tokens
- `task_verifications`: Tracks verification attempts and statuses

## Environment Variables

Required environment variables:
- `SUPABASE_URL`: URL for Supabase instance
- `SUPABASE_SERVICE_ROLE_KEY`: Supabase service role key for DB access
- `TWITTER_CLIENT_ID`: Twitter/X OAuth client ID
- `TWITTER_CLIENT_SECRET`: Twitter/X OAuth client secret
- `TWITTER_API_DOT_IO_API_KEY`: API key for twitterapi.io service