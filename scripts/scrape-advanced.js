#!/usr/bin/env node
/**
 * Scrape ALL tweets from a user using advanced_search endpoint
 * This includes retweets, replies, and all tweet types
 * Usage: node scrape-advanced.js <username> [output_file]
 */

const axios = require('axios');
const fs = require('fs');
const path = require('path');

const API_KEY = process.env.TWITTERAPI_API_KEY;
if (!API_KEY) {
  console.error('Missing TWITTERAPI_API_KEY (set env var)');
  process.exit(2);
}
const BASE_URL = 'https://api.twitterapi.io/twitter';
const DELAY_MS = 1100; // Slightly over 1 second for safety

async function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function fetchPage(query, cursor = null) {
  const params = {
    query,
    queryType: 'Latest',
  };
  if (cursor) params.cursor = cursor;

  const response = await axios.get(`${BASE_URL}/tweet/advanced_search`, {
    params,
    headers: {
      'X-API-Key': API_KEY,
      'Content-Type': 'application/json',
    },
    timeout: 30000,
  });

  return response.data;
}

async function getAccountInfo() {
  const response = await axios.get('https://api.twitterapi.io/oapi/my/info', {
    headers: { 'X-API-Key': API_KEY },
  });
  return response.data;
}

async function scrapeAllTweets(username) {
  console.log(`\n=== TwitterAPI.io Advanced Scraper ===`);

  // Check credits first
  let startCredits = 0;
  try {
    const accountInfo = await getAccountInfo();
    startCredits = accountInfo.recharge_credits || 0;
    console.log(`Starting credits: ${startCredits.toLocaleString()}`);
  } catch (e) {
    console.log('Could not fetch account info');
  }

  const query = `from:${username}`;
  console.log(`\nQuery: "${query}"`);
  console.log(`Scraping all tweets from @${username}...`);

  const allTweets = [];
  const seenIds = new Set();
  let cursor = null;
  let hasNextPage = true;
  let pageCount = 0;
  let errorCount = 0;
  const maxErrors = 5;

  const startTime = Date.now();

  while (hasNextPage && errorCount < maxErrors) {
    try {
      const data = await fetchPage(query, cursor);
      pageCount++;

      if (data.tweets && Array.isArray(data.tweets)) {
        // Deduplicate
        for (const tweet of data.tweets) {
          if (!seenIds.has(tweet.id)) {
            seenIds.add(tweet.id);
            allTweets.push(tweet);
          }
        }
        console.log(`Page ${pageCount}: ${allTweets.length} unique tweets (${data.tweets.length} on this page)`);
      } else {
        console.log(`Page ${pageCount}: No tweets in response`);
      }

      hasNextPage = data.has_next_page === true;
      cursor = data.next_cursor;
      errorCount = 0; // Reset on success

      if (hasNextPage && cursor) {
        await sleep(DELAY_MS);
      } else if (!cursor) {
        console.log('No cursor returned, ending pagination');
        hasNextPage = false;
      }
    } catch (error) {
      errorCount++;
      const errMsg = error.response?.data?.error || error.message;
      console.error(`Error on page ${pageCount + 1}: ${errMsg}`);

      if (error.response?.status === 429) {
        console.log('Rate limited, waiting 10 seconds...');
        await sleep(10000);
      } else if (errorCount < maxErrors) {
        console.log(`Retrying in 5 seconds... (${errorCount}/${maxErrors})`);
        await sleep(5000);
      }
    }
  }

  const duration = ((Date.now() - startTime) / 1000).toFixed(1);

  // Check credits used
  let creditsUsed = 0;
  try {
    const accountInfo = await getAccountInfo();
    creditsUsed = startCredits - (accountInfo.recharge_credits || 0);
    console.log(`\nCredits used: ${creditsUsed.toLocaleString()}`);
    console.log(`Credits remaining: ${accountInfo.recharge_credits?.toLocaleString()}`);
  } catch (e) {}

  console.log(`\n=== Scrape Complete ===`);
  console.log(`Total unique tweets: ${allTweets.length}`);
  console.log(`Pages fetched: ${pageCount}`);
  console.log(`Duration: ${duration}s`);

  return {
    username,
    query,
    total_tweets: allTweets.length,
    pages_fetched: pageCount,
    duration_seconds: parseFloat(duration),
    credits_used: creditsUsed,
    scraped_at: new Date().toISOString(),
    tweets: allTweets,
  };
}

async function main() {
  const username = process.argv[2] || 'pipelineabuser';
  const outputFile = process.argv[3] || path.join(
    process.env.HOME || '/home/agent',
    'downloads/twitter',
    `${username}-advanced-all-tweets.json`
  );

  // Ensure output directory exists
  const outputDir = path.dirname(outputFile);
  if (!fs.existsSync(outputDir)) {
    fs.mkdirSync(outputDir, { recursive: true });
  }

  try {
    const result = await scrapeAllTweets(username);

    // Save to file
    fs.writeFileSync(outputFile, JSON.stringify(result, null, 2));
    console.log(`\nSaved to: ${outputFile}`);
    console.log(`File size: ${(fs.statSync(outputFile).size / 1024 / 1024).toFixed(2)} MB`);

    // Also save a summary CSV
    const csvFile = outputFile.replace('.json', '-summary.csv');
    const csvHeader = 'id,created_at,type,text,retweets,likes,replies,views,is_retweet,is_reply\n';
    const csvRows = result.tweets.map(t => {
      const text = (t.text || '').replace(/"/g, '""').replace(/\n/g, ' ').substring(0, 500);
      const isRetweet = t.text?.startsWith('RT @') ? 'true' : 'false';
      const isReply = t.isReply ? 'true' : 'false';
      return `"${t.id}","${t.createdAt}","${t.type || 'tweet'}","${text}",${t.retweetCount || 0},${t.likeCount || 0},${t.replyCount || 0},${t.viewCount || 0},${isRetweet},${isReply}`;
    }).join('\n');
    fs.writeFileSync(csvFile, csvHeader + csvRows);
    console.log(`Summary CSV: ${csvFile}`);

  } catch (error) {
    console.error('Fatal error:', error.message);
    process.exit(1);
  }
}

main();
