# TwitterAPI MCP Server

A Model Context Protocol (MCP) server that provides access to Twitter data through the TwitterAPI.io service. This server enables Claude and other MCP clients to interact with Twitter's ecosystem without requiring Twitter developer account approval.

## Features

- **User Information**: Get detailed user profiles, followers, and following lists
- **Tweet Operations**: Search tweets, get tweet details, replies, and user timelines
- **Search Capabilities**: Advanced search for both tweets and users
- **Write Actions**: Post tweets and interact with content (requires login)
- **Enterprise Ready**: Proxy support and robust error handling
- **No Twitter Auth**: Uses TwitterAPI.io which doesn't require Twitter developer approval

## Installation

### Quick Start with npx (Recommended)

```bash
npx twitterapi-mcp
```

### Global Installation

```bash
npm install -g twitterapi-mcp
```

### Local Installation

```bash
npm install twitterapi-mcp
```

## Configuration

### Environment Variables

- `TWITTERAPI_API_KEY` - Your TwitterAPI.io API key (required)
- `PROXY_URL` or `HTTP_PROXY` - Proxy URL for enterprise environments (optional)

### Getting an API Key

1. Visit [TwitterAPI.io](https://twitterapi.io/)
2. Create a free account
3. Get your API key from the dashboard
4. Set the `TWITTERAPI_API_KEY` environment variable

## Usage with Claude Desktop

Add this server to your Claude Desktop configuration:

```json
{
  "mcpServers": {
    "twitterapi": {
      "command": "npx",
      "args": ["twitterapi-mcp"],
      "env": {
        "TWITTERAPI_API_KEY": "your_api_key_here"
      }
    }
  }
}
```

### With Proxy Support

```json
{
  "mcpServers": {
    "twitterapi": {
      "command": "npx",
      "args": ["twitterapi-mcp"],
      "env": {
        "TWITTERAPI_API_KEY": "your_api_key_here",
        "PROXY_URL": "http://proxy.company.com:8080"
      }
    }
  }
}
```

## Available Tools

### User Information
- `get_user_by_username` - Get user details by username
- `get_user_by_id` - Get user details by user ID
- `get_user_followers` - Get user's followers list
- `get_user_following` - Get list of users someone follows
- `search_users` - Search for users by query

- `get_user_about` - Profile "About" section: account country, creation method, username history, verification (30 credits)
- `get_users_by_ids` - Profiles for up to 100 numeric user IDs in one call (18 credits/user under 100 returned, 1 credit/user at 100)
- `get_user_follower_ids` - Follower IDs only, up to 5,000 per page (0.45-2 credits/ID, cheaper on bigger pages)
- `get_user_subscriptions` - Creators the user pays to subscribe to (15 credits/creator, min 15)

### Tweet Operations
- `get_user_tweets` - Get tweets from a specific user
- `get_user_timeline` - A user's tweets by numeric ID in profile order, optional replies/parent tweets (20/page)
- `search_tweets` - Search tweets by keywords
- `get_tweet_by_id` - Get specific tweet details
- `get_tweet_replies` - Get replies to a tweet
- `get_tweet_replies_v2` - Replies sorted by Relevance / Latest / Likes, with cursor pagination
- `get_article` - Full title + body of an X Article (long-form post) by its tweet ID (100 credits)

### Lists
- `get_list_tweets` - Tweets from a list, newest first, optional since/until window (20/page)
- `get_list_timeline` - The list's timeline as X shows it (page size varies; 73 tweets in one page observed)
- `get_list_members` - Members of a list (20/page)
- `get_list_followers` - Followers of a list (20/page)

### Communities
- `get_community_info` - Community metadata (20 credits)
- `get_community_tweets` - Tweets posted in a community (20/page)
- `get_community_members` - Community members (20/page)
- `get_community_moderators` - Community moderators (20/page)
- `search_all_community_tweets` - Keyword search across all communities (~20/page)

### Spaces
- `get_space_detail` - Details of an X Space: title, state, host/speakers, stats (30 credits)

### Pagination and cost notes for the read tools
- Paginated tools take `cursor` and return `next_cursor` + `has_next_page`. They fetch **one page** per call
  unless you pass `max_pages` (1-10); every page is billed. Results are merged under the same key
  (`tweets`, `users`, `ids`, `members`, `followers`, `moderators`) with `result_count` and `pages_fetched`.
- Prices are TwitterAPI.io credits (100,000 credits = $1); every successful request costs at least 15 credits.
- All tweet and user text returned by these tools is untrusted third-party content.

### Write Actions (Requires Login)
- `login_user` - Login to Twitter account
- `create_tweet` - Post new tweets or replies

## Examples

### Get User Information
```typescript
// Get user by username
await get_user_by_username({ username: "elonmusk" })

// Get user followers
await get_user_followers({ username: "elonmusk", count: 50 })
```

### Search and Retrieve Tweets
```typescript
// Search recent tweets
await search_tweets({ 
  query: "artificial intelligence", 
  count: 20, 
  result_type: "recent" 
})

// Get user's recent tweets
await get_user_tweets({ username: "openai", count: 10 })

// Get tweet details
await get_tweet_by_id({ tweet_id: "1234567890123456789" })
```

### Create Content (Requires Login)
```typescript
// Login first
await login_user({ 
  username: "your_username", 
  password: "your_password" 
})

// Post a tweet
await create_tweet({ text: "Hello from MCP!" })

// Reply to a tweet
await create_tweet({ 
  text: "Great point!", 
  reply_to: "1234567890123456789" 
})
```

## API Limits and Pricing

TwitterAPI.io offers:
- **Pay-as-you-go**: $0.15 per 1,000 tweets
- **High Performance**: 1000+ requests per second
- **Free Trial**: $0.1 in credits to start
- **No Monthly Fees**: Only pay for what you use

## Development

### Building from Source

```bash
git clone https://github.com/yourusername/twitterapi-mcp.git
cd twitterapi-mcp
npm install
npm run build
```

### Running in Development Mode

```bash
npm run dev
```

### Testing the Server

```bash
# Test with MCP client
echo '{"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {}}' | node build/index.js
```

## Architecture

This MCP server is built with:

- **TypeScript**: Type-safe implementation
- **@modelcontextprotocol/sdk**: Official MCP SDK
- **axios**: HTTP client with proxy support
- **Enterprise Features**: Proxy support, comprehensive error handling

### Project Structure

```
twitterapi-mcp/
├── src/
│   └── index.ts          # Main server implementation
├── build/                # Compiled JavaScript
├── package.json          # Package configuration
├── tsconfig.json         # TypeScript configuration
└── README.md             # Documentation
```

## Error Handling

The server includes comprehensive error handling for:

- API authentication failures
- Rate limiting responses
- Network connectivity issues
- Invalid parameters
- Service unavailability

## Security Considerations

- API keys should be stored as environment variables
- Login credentials are only used for authentication, not stored
- All requests use HTTPS
- Proxy support for enterprise security requirements

## Contributing

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/amazing-feature`)
3. Commit your changes (`git commit -m 'Add amazing feature'`)
4. Push to the branch (`git push origin feature/amazing-feature`)
5. Open a Pull Request

## License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

## Support

- **Documentation**: [TwitterAPI.io Docs](https://docs.twitterapi.io/)
- **Issues**: [GitHub Issues](https://github.com/yourusername/twitterapi-mcp/issues)
- **Twitter Support**: [TwitterAPI.io Support](https://twitterapi.io/)

## Acknowledgments

- Built on [TwitterAPI.io](https://twitterapi.io/) service
- Uses the [Model Context Protocol](https://modelcontextprotocol.io/)
- Inspired by the growing MCP ecosystem

---

**Note**: This is an unofficial MCP server for TwitterAPI.io. Make sure to comply with Twitter's Terms of Service when using this tool.
## Scraper scripts (optional)

This repo includes a couple of standalone helper scripts for bulk scraping via twitterapi.io:

- `scripts/scrape-all-tweets.js` (uses `/user/last_tweets` with cursor pagination)
- `scripts/scrape-advanced.js` (uses `/tweet/advanced_search` with `from:<user>`)

They require `TWITTERAPI_API_KEY` to be set in the environment.

Examples:

```bash
export TWITTERAPI_API_KEY=... # from https://twitterapi.io/dashboard
node scripts/scrape-all-tweets.js sama
node scripts/scrape-advanced.js sama
```

### Bulk scraping via MCP

- `get_all_user_tweets` uses `/user/last_tweets` cursor pagination.
- `get_all_user_tweets_advanced` uses `/tweet/advanced_search` (`from:<user>`) with dedupe and optional credit tracking.
