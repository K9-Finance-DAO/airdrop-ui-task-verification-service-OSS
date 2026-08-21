# Task Worker

A Node.js application for processing task verification queues and interacting with X (Twitter) API.

## Environment Variables Setup

This application uses environment variables for configuration. Create a `.env` file in the root directory with the following variables:

```
# Supabase Configuration
SUPABASE_URL=your_supabase_url
SUPABASE_SERVICE_ROLE_KEY=your_supabase_service_role_key

# Twitter/X API Configuration
TWITTER_CLIENT_ID=your_twitter_client_id
TWITTER_CLIENT_SECRET=your_twitter_client_secret
TWITTER_API_DOT_IO_API_KEY=your_twitter_api_dot_io_api_key
```

Replace the placeholder values with your actual credentials.

## Installation

```bash
npm install
```

## Running the Application

```bash
node worker.js
```

## Security Notes

- Never commit your `.env` file to version control
- Keep your API keys and secrets secure
- Consider using a `.env.example` file for documentation without actual values 