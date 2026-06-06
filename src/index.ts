#!/usr/bin/env node

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  Tool,
  CallToolResult,
  ErrorCode,
  McpError
} from '@modelcontextprotocol/sdk/types.js';
import axios, { AxiosInstance, AxiosRequestConfig } from 'axios';
import { HttpsProxyAgent } from 'https-proxy-agent';

import {
  DEFAULT_XQUIK_BASE_URL,
  mapResultTypeToXquikQueryType,
  searchXquik,
  shouldUseXquikRead,
} from './xquik.js';
import type { XquikSearchPayload } from './xquik.js';

/**
 * Interface definitions for TwitterAPI.io responses
 */
interface TwitterUser {
  id: string;
  username: string;
  name: string;
  description?: string;
  verified?: boolean;
  followers_count?: number;
  following_count?: number;
  tweet_count?: number;
  profile_image_url?: string;
  created_at?: string;
}

interface Tweet {
  id: string;
  text: string;
  author: TwitterUser;
  created_at: string;
  public_metrics?: {
    retweet_count: number;
    like_count: number;
    reply_count: number;
    quote_count: number;
  };
  in_reply_to?: string;
  referenced_tweets?: Array<{
    type: 'retweeted' | 'quoted' | 'replied_to';
    id: string;
  }>;
}

interface SearchResponse {
  data: Tweet[];
  meta?: {
    result_count: number;
    next_token?: string;
  };
}

interface UserResponse {
  data: TwitterUser;
}

interface TweetsResponse {
  data: Tweet[];
}

/**
 * TwitterAPI.io MCP Server
 * Provides access to Twitter data through TwitterAPI.io service
 */
class TwitterAPIMCPServer {
  private server: Server;
  private apiClient: AxiosInstance;
  private apiKey: string;
  private xquikApiKey: string;
  private xquikBaseUrl: string;
  private xReadBackend: string;
  private loginCookie: string | null = null;

  constructor() {
    // Get API key from environment
    this.apiKey = process.env.TWITTERAPI_API_KEY || '';
    this.xquikApiKey = process.env.XQUIK_API_KEY || process.env.HERMES_TWEET_API_KEY || '';
    this.xquikBaseUrl = (
      process.env.XQUIK_BASE_URL ||
      process.env.HERMES_TWEET_BASE_URL ||
      DEFAULT_XQUIK_BASE_URL
    ).replace(/\/+$/, '');
    this.xReadBackend = (process.env.X_READ_BACKEND || '').toLowerCase();

    if (!this.apiKey && !this.xquikApiKey) {
      console.error(
        'Warning: TWITTERAPI_API_KEY is not set. Search tools can also use XQUIK_API_KEY with X_READ_BACKEND=xquik.'
      );
    }

    this.server = new Server(
      {
        name: 'twitterapi-mcp-server',
        version: '1.0.0',
      },
      {
        capabilities: {
          tools: {},
        },
      }
    );

    // Configure axios client with proxy support
    const axiosConfig: AxiosRequestConfig = {
      baseURL: 'https://api.twitterapi.io/twitter',
      timeout: 30000,
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'TwitterAPI-MCP-Server/1.0.0'
      }
    };

    // Proxy support for enterprise environments
    const proxyUrl = process.env.PROXY_URL || process.env.HTTP_PROXY || process.env.HTTPS_PROXY;
    if (proxyUrl) {
      axiosConfig.httpsAgent = new HttpsProxyAgent(proxyUrl);
      axiosConfig.proxy = false;
      console.error('Using configured proxy');
    }

    this.apiClient = axios.create(axiosConfig);

    this.setupToolHandlers();
  }

  private shouldUseXquikRead(): boolean {
    return shouldUseXquikRead(this.xReadBackend, this.apiKey, this.xquikApiKey);
  }

  private async searchWithXquik(
    query: string,
    limit: number,
    queryType: string = 'Latest',
    cursor?: string
  ): Promise<XquikSearchPayload> {
    return await searchXquik(
      this.xquikApiKey,
      this.xquikBaseUrl,
      query,
      limit,
      queryType,
      cursor
    );
  }

  private setupToolHandlers(): void {
    this.server.setRequestHandler(ListToolsRequestSchema, async () => {
      return {
        tools: [
          {
            name: 'get_user_by_username',
            description: 'Get Twitter user information by username',
            inputSchema: {
              type: 'object',
              properties: {
                username: {
                  type: 'string',
                  description: 'Twitter username (without @)',
                },
              },
              required: ['username'],
            },
          } as Tool,
          {
            name: 'get_user_by_id',
            description: 'Get Twitter user information by user ID',
            inputSchema: {
              type: 'object',
              properties: {
                user_id: {
                  type: 'string',
                  description: 'Twitter user ID',
                },
              },
              required: ['user_id'],
            },
          } as Tool,
          {
            name: 'get_user_tweets',
            description: 'Get tweets from a specific user (supports pagination via cursor)',
            inputSchema: {
              type: 'object',
              properties: {
                username: {
                  type: 'string',
                  description: 'Twitter username (without @)',
                },
                count: {
                  type: 'number',
                  description: 'Number of tweets to retrieve (default: 10, max: 100)',
                  minimum: 1,
                  maximum: 100,
                },
                cursor: {
                  type: 'string',
                  description: 'Pagination cursor from previous response (next_cursor field)',
                },
              },
              required: ['username'],
            },
          } as Tool,
          {
            name: 'get_all_user_tweets',
            description: 'Get ALL tweets from a user with automatic pagination. Returns tweets in batches and provides progress. Use for scraping complete tweet history.',
            inputSchema: {
              type: 'object',
              properties: {
                username: {
                  type: 'string',
                  description: 'Twitter username (without @)',
                },
                max_tweets: {
                  type: 'number',
                  description: 'Maximum tweets to retrieve (default: all, use to limit)',
                },
                delay_ms: {
                  type: 'number',
                  description: 'Delay between requests in ms (default: 1000, min: 500)',
                },
              },
              required: ['username'],
            },
          } as Tool,
          {
            name: 'get_all_user_tweets_advanced',
            description: 'Get ALL tweets from a user using advanced_search with automatic pagination + dedupe. Optionally track credit usage.',
            inputSchema: {
              type: 'object',
              properties: {
                username: {
                  type: 'string',
                  description: 'Twitter username (without @)',
                },
                max_tweets: {
                  type: 'number',
                  description: 'Maximum tweets to retrieve (default: all, use to limit)',
                },
                delay_ms: {
                  type: 'number',
                  description: 'Delay between requests in ms (default: 1100, min: 500)',
                },
                include_raw: {
                  type: 'boolean',
                  description: 'Include last page raw response metadata (default: false)',
                },
                track_credits: {
                  type: 'boolean',
                  description: 'Compute credits used (requires two calls to /oapi/my/info) (default: false)',
                },
              },
              required: ['username'],
            },
          } as Tool,
          {
            name: 'search_tweets',
            description: 'Search for tweets using keywords',
            inputSchema: {
              type: 'object',
              properties: {
                query: {
                  type: 'string',
                  description: 'Search query for tweets',
                },
                count: {
                  type: 'number',
                  description: 'Number of tweets to retrieve (default: 10, max: 100)',
                  minimum: 1,
                  maximum: 100,
                },
                result_type: {
                  type: 'string',
                  description: 'Type of search results',
                  enum: ['recent', 'popular', 'mixed'],
                },
              },
              required: ['query'],
            },
          } as Tool,
          {
            name: 'get_tweet_by_id',
            description: 'Get a specific tweet by its ID',
            inputSchema: {
              type: 'object',
              properties: {
                tweet_id: {
                  type: 'string',
                  description: 'Twitter tweet ID',
                },
              },
              required: ['tweet_id'],
            },
          } as Tool,
          {
            name: 'get_tweet_replies',
            description: 'Get replies to a specific tweet',
            inputSchema: {
              type: 'object',
              properties: {
                tweet_id: {
                  type: 'string',
                  description: 'Twitter tweet ID',
                },
                count: {
                  type: 'number',
                  description: 'Number of replies to retrieve (default: 10, max: 100)',
                  minimum: 1,
                  maximum: 100,
                },
              },
              required: ['tweet_id'],
            },
          } as Tool,
          {
            name: 'get_user_followers',
            description: 'Get followers of a specific user',
            inputSchema: {
              type: 'object',
              properties: {
                username: {
                  type: 'string',
                  description: 'Twitter username (without @)',
                },
                count: {
                  type: 'number',
                  description: 'Number of followers to retrieve (default: 20, max: 100)',
                  minimum: 1,
                  maximum: 100,
                },
              },
              required: ['username'],
            },
          } as Tool,
          {
            name: 'get_user_following',
            description: 'Get users that a specific user is following',
            inputSchema: {
              type: 'object',
              properties: {
                username: {
                  type: 'string',
                  description: 'Twitter username (without @)',
                },
                count: {
                  type: 'number',
                  description: 'Number of following to retrieve (default: 20, max: 100)',
                  minimum: 1,
                  maximum: 100,
                },
              },
              required: ['username'],
            },
          } as Tool,
          {
            name: 'search_users',
            description: 'Search for Twitter users',
            inputSchema: {
              type: 'object',
              properties: {
                query: {
                  type: 'string',
                  description: 'Search query for users',
                },
                count: {
                  type: 'number',
                  description: 'Number of users to retrieve (default: 10, max: 50)',
                  minimum: 1,
                  maximum: 50,
                },
              },
              required: ['query'],
            },
          } as Tool,
          {
            name: 'login_user',
            description: 'Login to Twitter account for write actions (requires username and password)',
            inputSchema: {
              type: 'object',
              properties: {
                username: {
                  type: 'string',
                  description: 'Twitter username or email',
                },
                password: {
                  type: 'string',
                  description: 'Twitter password',
                },
              },
              required: ['username', 'password'],
            },
          } as Tool,
          {
            name: 'create_tweet',
            description: 'Create a new tweet (requires login)',
            inputSchema: {
              type: 'object',
              properties: {
                text: {
                  type: 'string',
                  description: 'Tweet text (max 280 characters)',
                  maxLength: 280,
                },
                reply_to: {
                  type: 'string',
                  description: 'Tweet ID to reply to (optional)',
                },
              },
              required: ['text'],
            },
          } as Tool,
          {
            name: 'get_my_info',
            description: 'Get your TwitterAPI.io account info including remaining credits/balance',
            inputSchema: {
              type: 'object',
              properties: {},
              required: [],
            },
          } as Tool,
          {
            name: 'get_user_mentions',
            description: 'Get tweets mentioning a specific user',
            inputSchema: {
              type: 'object',
              properties: {
                username: {
                  type: 'string',
                  description: 'Twitter username (without @)',
                },
                cursor: {
                  type: 'string',
                  description: 'Pagination cursor',
                },
              },
              required: ['username'],
            },
          } as Tool,
          {
            name: 'get_tweet_quotes',
            description: 'Get quote tweets of a specific tweet',
            inputSchema: {
              type: 'object',
              properties: {
                tweet_id: {
                  type: 'string',
                  description: 'Tweet ID to get quotes for',
                },
                cursor: {
                  type: 'string',
                  description: 'Pagination cursor',
                },
              },
              required: ['tweet_id'],
            },
          } as Tool,
          {
            name: 'get_tweet_retweeters',
            description: 'Get users who retweeted a specific tweet',
            inputSchema: {
              type: 'object',
              properties: {
                tweet_id: {
                  type: 'string',
                  description: 'Tweet ID',
                },
                cursor: {
                  type: 'string',
                  description: 'Pagination cursor',
                },
              },
              required: ['tweet_id'],
            },
          } as Tool,
          {
            name: 'get_trends',
            description: 'Get Twitter trending topics by location (WOEID)',
            inputSchema: {
              type: 'object',
              properties: {
                woeid: {
                  type: 'number',
                  description: 'Where On Earth ID (1 = worldwide, 23424977 = USA, 23424975 = UK)',
                },
              },
              required: [],
            },
          } as Tool,
          {
            name: 'get_verified_followers',
            description: 'Get only verified followers of a user',
            inputSchema: {
              type: 'object',
              properties: {
                username: {
                  type: 'string',
                  description: 'Twitter username (without @)',
                },
                cursor: {
                  type: 'string',
                  description: 'Pagination cursor',
                },
              },
              required: ['username'],
            },
          } as Tool,
          {
            name: 'check_follow_relationship',
            description: 'Check if one user follows another',
            inputSchema: {
              type: 'object',
              properties: {
                source_username: {
                  type: 'string',
                  description: 'Username to check if following',
                },
                target_username: {
                  type: 'string',
                  description: 'Username to check if followed',
                },
              },
              required: ['source_username', 'target_username'],
            },
          } as Tool,
          {
            name: 'get_tweet_thread',
            description: 'Get the full thread/conversation context of a tweet',
            inputSchema: {
              type: 'object',
              properties: {
                tweet_id: {
                  type: 'string',
                  description: 'Tweet ID',
                },
              },
              required: ['tweet_id'],
            },
          } as Tool,
          {
            name: 'advanced_search',
            description: 'Advanced tweet search with full query syntax (from:user, since:date, min_retweets:N, etc)',
            inputSchema: {
              type: 'object',
              properties: {
                query: {
                  type: 'string',
                  description: 'Search query with operators (e.g., "from:elonmusk since:2024-01-01 min_retweets:100")',
                },
                query_type: {
                  type: 'string',
                  enum: ['Latest', 'Top'],
                  description: 'Sort by Latest or Top tweets',
                },
                cursor: {
                  type: 'string',
                  description: 'Pagination cursor for next page',
                },
              },
              required: ['query'],
            },
          } as Tool,
        ],
      };
    });

    this.server.setRequestHandler(CallToolRequestSchema, async (request) => {
      try {
        const { name, arguments: args } = request.params;
        
        if (!args) {
          throw new McpError(ErrorCode.InvalidParams, 'Missing arguments');
        }

        switch (name) {
          case 'get_user_by_username':
            return await this.getUserByUsername(args.username as string);

          case 'get_user_by_id':
            return await this.getUserById(args.user_id as string);

          case 'get_user_tweets':
            return await this.getUserTweets(
              args.username as string,
              args.count as number,
              args.cursor as string | undefined
            );

          case 'get_all_user_tweets':
            return await this.getAllUserTweets(
              args.username as string,
              args.max_tweets as number | undefined,
              args.delay_ms as number | undefined
            );


          case 'get_all_user_tweets_advanced':
            return await this.getAllUserTweetsAdvanced(
              args.username as string,
              args.max_tweets as number | undefined,
              args.delay_ms as number | undefined,
              args.include_raw as boolean | undefined,
              args.track_credits as boolean | undefined
            );

          case 'search_tweets':
            return await this.searchTweets(
              args.query as string,
              args.count as number,
              args.result_type as string
            );

          case 'get_tweet_by_id':
            return await this.getTweetById(args.tweet_id as string);

          case 'get_tweet_replies':
            return await this.getTweetReplies(
              args.tweet_id as string,
              args.count as number
            );

          case 'get_user_followers':
            return await this.getUserFollowers(
              args.username as string,
              args.count as number
            );

          case 'get_user_following':
            return await this.getUserFollowing(
              args.username as string,
              args.count as number
            );

          case 'search_users':
            return await this.searchUsers(
              args.query as string,
              args.count as number
            );

          case 'login_user':
            return await this.loginUser(
              args.username as string,
              args.password as string
            );

          case 'create_tweet':
            return await this.createTweet(
              args.text as string,
              args.reply_to as string
            );

          case 'get_my_info':
            return await this.getMyInfo();

          case 'get_user_mentions':
            return await this.getUserMentions(
              args.username as string,
              args.cursor as string | undefined
            );

          case 'get_tweet_quotes':
            return await this.getTweetQuotes(
              args.tweet_id as string,
              args.cursor as string | undefined
            );

          case 'get_tweet_retweeters':
            return await this.getTweetRetweeters(
              args.tweet_id as string,
              args.cursor as string | undefined
            );

          case 'get_trends':
            return await this.getTrends(args.woeid as number | undefined);

          case 'get_verified_followers':
            return await this.getVerifiedFollowers(
              args.username as string,
              args.cursor as string | undefined
            );

          case 'check_follow_relationship':
            return await this.checkFollowRelationship(
              args.source_username as string,
              args.target_username as string
            );

          case 'get_tweet_thread':
            return await this.getTweetThread(args.tweet_id as string);

          case 'advanced_search':
            return await this.advancedSearch(
              args.query as string,
              args.query_type as string | undefined,
              args.cursor as string | undefined
            );

          default:
            throw new McpError(
              ErrorCode.MethodNotFound,
              `Unknown tool: ${name}`
            );
        }
      } catch (error) {
        if (error instanceof McpError) {
          throw error;
        }
        
        const message = error instanceof Error ? error.message : 'Unknown error occurred';
        throw new McpError(ErrorCode.InternalError, `TwitterAPI.io error: ${message}`);
      }
    });
  }

  private async makeRequest(
    endpoint: string,
    params?: Record<string, any>,
    options?: {
      retry?: {
        maxRetries?: number;
        baseDelayMs?: number;
      };
    }
  ): Promise<any> {
    const maxRetries = options?.retry?.maxRetries ?? 3;
    const baseDelayMs = options?.retry?.baseDelayMs ?? 1000;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        const config: AxiosRequestConfig = {
          headers: {},
          params: params || {},
        };

        // Add API key if available
        if (this.apiKey && config.headers) {
          config.headers['x-api-key'] = this.apiKey;
        }

        // Add login cookie for write actions
        if (this.loginCookie && config.headers) {
          config.headers['Cookie'] = this.loginCookie;
        }

        const response = await this.apiClient.get(endpoint, config);
        return response.data;
      } catch (error) {
        if (axios.isAxiosError(error)) {
          const statusCode = error.response?.status || 500;

          // Retry on rate limit + transient server errors
          const shouldRetry = statusCode === 429 || (statusCode >= 500 && statusCode <= 599);
          if (shouldRetry && attempt < maxRetries) {
            const jitter = Math.floor(Math.random() * 250);
            const delay = baseDelayMs * Math.pow(2, attempt) + jitter;
            await new Promise((r) => setTimeout(r, delay));
            continue;
          }

          const errorMessage = (error.response?.data as any)?.error || error.message;
          throw new Error(`TwitterAPI.io API error (${statusCode}): ${errorMessage}`);
        }
        throw error;
      }
    }

    throw new Error('TwitterAPI.io API error: exhausted retries');
  }

  private async makePostRequest(endpoint: string, data: Record<string, any>): Promise<any> {
    const maxRetries = 3;
    const baseDelayMs = 1000;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        const config: AxiosRequestConfig = {
          headers: {},
        };

        // Add API key if available
        if (this.apiKey && config.headers) {
          config.headers['x-api-key'] = this.apiKey;
        }

        // Add login cookie for write actions
        if (this.loginCookie && config.headers) {
          config.headers['Cookie'] = this.loginCookie;
        }

        const response = await this.apiClient.post(endpoint, data, config);
        return response.data;
      } catch (error) {
        if (axios.isAxiosError(error)) {
          const statusCode = error.response?.status || 500;
          const shouldRetry = statusCode === 429 || (statusCode >= 500 && statusCode <= 599);
          if (shouldRetry && attempt < maxRetries) {
            const jitter = Math.floor(Math.random() * 250);
            const delay = baseDelayMs * Math.pow(2, attempt) + jitter;
            await new Promise((r) => setTimeout(r, delay));
            continue;
          }
          const errorMessage = (error.response?.data as any)?.error || error.message;
          throw new Error(`TwitterAPI.io API error (${statusCode}): ${errorMessage}`);
        }
        throw error;
      }
    }

    throw new Error('TwitterAPI.io API error: exhausted retries');
  }

  private async getUserByUsername(username: string): Promise<CallToolResult> {
    const data = await this.makeRequest(`/user/info`, { userName: username });
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(data, null, 2),
        },
      ],
    };
  }

  private async getUserById(userId: string): Promise<CallToolResult> {
    const data = await this.makeRequest(`/user/info`, { user_id: userId });
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(data, null, 2),
        },
      ],
    };
  }

  private async getUserTweets(username: string, count: number = 10, cursor?: string): Promise<CallToolResult> {
    const params: Record<string, any> = {
      userName: username,
      count: Math.min(count, 100),
    };
    if (cursor) {
      params.cursor = cursor;
    }
    const data = await this.makeRequest(`/user/last_tweets`, params);
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(data, null, 2),
        },
      ],
    };
  }

  private async getAllUserTweets(
    username: string,
    maxTweets?: number,
    delayMs: number = 1000
  ): Promise<CallToolResult> {
    const allTweets: any[] = [];
    let cursor: string | undefined = undefined;
    let hasNextPage = true;
    let pageCount = 0;
    const effectiveDelay = Math.max(delayMs, 500); // Minimum 500ms delay

    try {
      while (hasNextPage) {
        const params: Record<string, any> = {
          userName: username,
          count: 20, // API returns max 20 per page
        };
        if (cursor) {
          params.cursor = cursor;
        }

        const data = await this.makeRequest(`/user/last_tweets`, params);
        pageCount++;

        if (data.data?.tweets && Array.isArray(data.data.tweets)) {
          allTweets.push(...data.data.tweets);
        }

        // Check pagination
        hasNextPage = data.has_next_page === true;
        cursor = data.next_cursor;

        // Check if we've reached the max
        if (maxTweets && allTweets.length >= maxTweets) {
          allTweets.splice(maxTweets); // Trim to exact max
          break;
        }

        // Rate limiting delay between requests
        if (hasNextPage) {
          await new Promise(resolve => setTimeout(resolve, effectiveDelay));
        }

        // Progress logging (to stderr so it doesn't interfere with MCP)
        console.error(`[get_all_user_tweets] Page ${pageCount}: ${allTweets.length} tweets collected...`);
      }

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              status: 'success',
              username,
              total_tweets: allTweets.length,
              pages_fetched: pageCount,
              tweets: allTweets,
            }, null, 2),
          },
        ],
      };
    } catch (error) {
      // Return partial results on error
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              status: 'partial',
              error: error instanceof Error ? error.message : 'Unknown error',
              username,
              total_tweets: allTweets.length,
              pages_fetched: pageCount,
              tweets: allTweets,
            }, null, 2),
          },
        ],
      };
    }
  }


  private async getAllUserTweetsAdvanced(
    username: string,
    maxTweets?: number,
    delayMs: number = 1100,
    includeRaw: boolean = false,
    trackCredits: boolean = false
  ): Promise<CallToolResult> {
    if (this.shouldUseXquikRead()) {
      return await this.getAllUserTweetsAdvancedWithXquik(
        username,
        maxTweets,
        delayMs,
        includeRaw,
        trackCredits
      );
    }

    const effectiveDelay = Math.max(delayMs ?? 1100, 500);
    const query = `from:${username}`;

    const allTweets: any[] = [];
    const seen = new Set<string>();

    let cursor: string | undefined = undefined;
    let hasNextPage = true;
    let pageCount = 0;
    let errorCount = 0;
    const maxErrors = 5;

    let startCredits: number | undefined;
    if (trackCredits) {
      try {
        const info = await this.getMyInfoJson();
        startCredits = info?.recharge_credits;
      } catch {
        // ignore
      }
    }

    let lastPageRaw: any;
    const startTime = Date.now();

    while (hasNextPage && errorCount < maxErrors) {
      try {
        const params: Record<string, any> = { query, queryType: 'Latest' };
        if (cursor) params.cursor = cursor;

        const data = await this.makeRequest('/tweet/advanced_search', params);
        lastPageRaw = data;
        pageCount++;

        const tweets = data?.tweets;
        if (Array.isArray(tweets)) {
          for (const t of tweets) {
            const id = String((t as any)?.id ?? '');
            if (!id) continue;
            if (seen.has(id)) continue;
            seen.add(id);
            allTweets.push(t);
          }
        }

        hasNextPage = data?.has_next_page === true;
        cursor = data?.next_cursor;
        errorCount = 0;

        if (maxTweets && allTweets.length >= maxTweets) {
          allTweets.splice(maxTweets);
          break;
        }

        if (hasNextPage && cursor) {
          await new Promise((r) => setTimeout(r, effectiveDelay));
        } else if (!cursor) {
          hasNextPage = false;
        }

        console.error(`[get_all_user_tweets_advanced] Page ${pageCount}: ${allTweets.length} unique tweets...`);
      } catch (err: any) {
        errorCount++;
        const msg = err?.message || String(err);

        if (msg.includes('API error (429)')) {
          console.error('[get_all_user_tweets_advanced] 429 rate limited; sleeping 10s');
          await new Promise((r) => setTimeout(r, 10000));
        } else if (errorCount < maxErrors) {
          console.error(`[get_all_user_tweets_advanced] error; retrying in 5s (${errorCount}/${maxErrors}): ${msg}`);
          await new Promise((r) => setTimeout(r, 5000));
        }
      }
    }

    const durationSeconds = (Date.now() - startTime) / 1000;

    let endCredits: number | undefined;
    if (trackCredits) {
      try {
        const info = await this.getMyInfoJson();
        endCredits = info?.recharge_credits;
      } catch {
        // ignore
      }
    }

    const result: any = {
      status: errorCount >= maxErrors ? 'partial' : 'success',
      username,
      query,
      total_tweets: allTweets.length,
      pages_fetched: pageCount,
      duration_seconds: Math.round(durationSeconds * 10) / 10,
      tweets: allTweets,
    };

    if (trackCredits && typeof startCredits === 'number' && typeof endCredits === 'number') {
      result.credits_start = startCredits;
      result.credits_end = endCredits;
      result.credits_used = startCredits - endCredits;
    }

    if (includeRaw && lastPageRaw != null) {
      result.last_page_raw = lastPageRaw;
    }

    return {
      content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
    };
  }

  private async getAllUserTweetsAdvancedWithXquik(
    username: string,
    maxTweets?: number,
    delayMs: number = 1100,
    includeRaw: boolean = false,
    trackCredits: boolean = false
  ): Promise<CallToolResult> {
    const effectiveDelay = Math.max(delayMs ?? 1100, 500);
    const query = `from:${username}`;
    const allTweets: any[] = [];
    const seen = new Set<string>();
    let cursor: string | undefined = undefined;
    let pageCount = 0;
    let lastPageRaw: any;
    const startTime = Date.now();

    do {
      const page = await this.searchWithXquik(query, 100, 'Latest', cursor);
      lastPageRaw = page;
      pageCount++;

      const tweets = Array.isArray(page.tweets) ? page.tweets : [];
      for (const tweet of tweets) {
        const id = String((tweet as any)?.id ?? '');
        if (!id || seen.has(id)) {
          continue;
        }
        seen.add(id);
        allTweets.push(tweet);
      }

      if (maxTweets && allTweets.length >= maxTweets) {
        allTweets.splice(maxTweets);
        break;
      }

      cursor = typeof page.next_cursor === 'string' ? page.next_cursor : undefined;
      if (cursor) {
        await new Promise((r) => setTimeout(r, effectiveDelay));
      }
    } while (cursor);

    const result: any = {
      status: 'success',
      backend: 'xquik',
      username,
      query,
      total_tweets: allTweets.length,
      pages_fetched: pageCount,
      duration_seconds: Math.round(((Date.now() - startTime) / 1000) * 10) / 10,
      tweets: allTweets,
    };

    if (trackCredits) {
      result.credits_tracking = 'unavailable for Xquik backend';
    }

    if (includeRaw && lastPageRaw != null) {
      result.last_page_raw = lastPageRaw;
    }

    return {
      content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
    };
  }

  private async searchTweets(
    query: string,
    count: number = 10,
    resultType: string = 'recent'
  ): Promise<CallToolResult> {
    if (this.shouldUseXquikRead()) {
      const data = await this.searchWithXquik(
        query,
        count,
        mapResultTypeToXquikQueryType(resultType)
      );
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(data, null, 2),
          },
        ],
      };
    }

    const data = await this.makeRequest(`/tweet/advanced_search`, {
      query,
      count: Math.min(count, 100),
      result_type: resultType,
    });
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(data, null, 2),
        },
      ],
    };
  }

  private async getTweetById(tweetId: string): Promise<CallToolResult> {
    // twitterapi.io expects tweet_ids (comma-separated), even for one id
    const data = await this.makeRequest(`/tweets`, { tweet_ids: tweetId });
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(data, null, 2),
        },
      ],
    };
  }

  private async getTweetReplies(tweetId: string, count: number = 10): Promise<CallToolResult> {
    const data = await this.makeRequest(`/tweet/replies`, {
      id: tweetId,
      count: Math.min(count, 100),
    });
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(data, null, 2),
        },
      ],
    };
  }

  private async getUserFollowers(username: string, count: number = 20): Promise<CallToolResult> {
    const data = await this.makeRequest(`/user/followers`, {
      userName: username,
      count: Math.min(count, 100),
    });
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(data, null, 2),
        },
      ],
    };
  }

  private async getUserFollowing(username: string, count: number = 20): Promise<CallToolResult> {
    const data = await this.makeRequest(`/user/followings`, {
      userName: username,
      count: Math.min(count, 100),
    });
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(data, null, 2),
        },
      ],
    };
  }

  private async searchUsers(query: string, count: number = 10): Promise<CallToolResult> {
    const data = await this.makeRequest(`/user/search`, {
      query,
      count: Math.min(count, 50),
    });
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(data, null, 2),
        },
      ],
    };
  }

  private async loginUser(username: string, password: string): Promise<CallToolResult> {
    try {
      const loginData = await this.makePostRequest('/user_login_v2', {
        userName: username,
        password,
      });

      // Store login cookie for future requests
      if (loginData.cookie) {
        this.loginCookie = loginData.cookie;
      }

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              success: true,
              message: 'Login successful',
              user: loginData.user || {},
            }, null, 2),
          },
        ],
      };
    } catch (error) {
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              success: false,
              error: error instanceof Error ? error.message : 'Login failed',
            }, null, 2),
          },
        ],
      };
    }
  }

  private async createTweet(text: string, replyTo?: string): Promise<CallToolResult> {
    if (!this.loginCookie) {
      throw new Error('Must login first before creating tweets');
    }

    const tweetData: Record<string, any> = { text };
    if (replyTo) {
      tweetData.reply_to = replyTo;
    }

    const data = await this.makePostRequest('/create_tweet_v2', tweetData);
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(data, null, 2),
        },
      ],
    };
  }


  private async getMyInfoJson(): Promise<any> {
    const config: any = {
      headers: {
        'X-API-Key': this.apiKey,
      },
    };
    const response = await axios.get('https://api.twitterapi.io/oapi/my/info', config);
    return response.data;
  }

  private async getMyInfo(): Promise<CallToolResult> {
    try {
      const config: AxiosRequestConfig = {
        headers: {
          'X-API-Key': this.apiKey,
        },
      };
      const response = await axios.get('https://api.twitterapi.io/oapi/my/info', config);
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(response.data, null, 2),
          },
        ],
      };
    } catch (error) {
      if (axios.isAxiosError(error)) {
        throw new Error(`API error: ${error.response?.data?.error || error.message}`);
      }
      throw error;
    }
  }

  private async getUserMentions(username: string, cursor?: string): Promise<CallToolResult> {
    const params: Record<string, any> = { userName: username };
    if (cursor) params.cursor = cursor;
    const data = await this.makeRequest('/user/mentions', params);
    return {
      content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
    };
  }

  private async getTweetQuotes(tweetId: string, cursor?: string): Promise<CallToolResult> {
    const params: Record<string, any> = { id: tweetId };
    if (cursor) params.cursor = cursor;
    const data = await this.makeRequest('/tweet/quotes', params);
    return {
      content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
    };
  }

  private async getTweetRetweeters(tweetId: string, cursor?: string): Promise<CallToolResult> {
    const params: Record<string, any> = { id: tweetId };
    if (cursor) params.cursor = cursor;
    const data = await this.makeRequest('/tweet/retweeters', params);
    return {
      content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
    };
  }

  private async getTrends(woeid: number = 1): Promise<CallToolResult> {
    const data = await this.makeRequest('/trends', { woeid });
    return {
      content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
    };
  }

  private async getVerifiedFollowers(username: string, cursor?: string): Promise<CallToolResult> {
    const params: Record<string, any> = { userName: username };
    if (cursor) params.cursor = cursor;
    const data = await this.makeRequest('/user/verifiedFollowers', params);
    return {
      content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
    };
  }

  private async checkFollowRelationship(sourceUsername: string, targetUsername: string): Promise<CallToolResult> {
    const data = await this.makeRequest('/user/check_follow_relationship', {
      source_screen_name: sourceUsername,
      target_screen_name: targetUsername,
    });
    return {
      content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
    };
  }

  private async getTweetThread(tweetId: string): Promise<CallToolResult> {
    const data = await this.makeRequest('/tweet/thread_context', { id: tweetId });
    return {
      content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
    };
  }

  private async advancedSearch(query: string, queryType: string = 'Latest', cursor?: string): Promise<CallToolResult> {
    if (this.shouldUseXquikRead()) {
      const data = await this.searchWithXquik(query, 20, queryType, cursor);
      return {
        content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
      };
    }

    const params: Record<string, any> = {
      query,
      queryType,
    };
    if (cursor) params.cursor = cursor;
    const data = await this.makeRequest('/tweet/advanced_search', params);
    return {
      content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
    };
  }

  async run(): Promise<void> {
    const transport = new StdioServerTransport();
    await this.server.connect(transport);
    console.error('TwitterAPI.io MCP server running on stdio');
  }
}

const server = new TwitterAPIMCPServer();
server.run().catch(console.error);
