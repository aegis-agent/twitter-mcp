#!/usr/bin/env node
/**
 * Scrape all tweets from a Twitter user using TwitterAPI.io
 * Usage: node scrape-all-tweets.js <username> [output_file]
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
const DELAY_MS = 1000; // 1 second between requests (safe for low QPS)

async function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function fetchPage(username, cursor = null) {
  const params = { userName: username };
  if (cursor) params.cursor = cursor;

  const response = await axios.get(`${BASE_URL}/user/last_tweets`, {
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
  console.log(`\n=== TwitterAPI.io Scraper ===`);

  // Check credits first
  try {
    const accountInfo = await getAccountInfo();
    console.log(`Credits remaining: ${accountInfo.recharge_credits?.toLocaleString() || 'unknown'}`);
  } catch (e) {
    console.log('Could not fetch account info');
  }

  console.log(`\nScraping all tweets from @${username}...`);

  const allTweets = [];
  let cursor = null;
  let hasNextPage = true;
  let pageCount = 0;
  let errorCount = 0;
  const maxErrors = 3;

  const startTime = Date.now();

  while (hasNextPage && errorCount < maxErrors) {
    try {
      const data = await fetchPage(username, cursor);
      pageCount++;

      if (data.data?.tweets && Array.isArray(data.data.tweets)) {
        allTweets.push(...data.data.tweets);
        console.log(`Page ${pageCount}: ${allTweets.length} tweets collected`);
      }

      hasNextPage = data.has_next_page === true;
      cursor = data.next_cursor;
      errorCount = 0; // Reset on success

      if (hasNextPage) {
        await sleep(DELAY_MS);
      }
    } catch (error) {
      errorCount++;
      console.error(`Error on page ${pageCount + 1}: ${error.message}`);
      if (errorCount < maxErrors) {
        console.log(`Retrying in 5 seconds... (${errorCount}/${maxErrors})`);
        await sleep(5000);
      }
    }
  }

  const duration = ((Date.now() - startTime) / 1000).toFixed(1);

  console.log(`\n=== Scrape Complete ===`);
  console.log(`Total tweets: ${allTweets.length}`);
  console.log(`Pages fetched: ${pageCount}`);
  console.log(`Duration: ${duration}s`);

  return {
    username,
    total_tweets: allTweets.length,
    pages_fetched: pageCount,
    duration_seconds: parseFloat(duration),
    scraped_at: new Date().toISOString(),
    tweets: allTweets,
  };
}

async function main() {
  const username = process.argv[2] || 'pipelineabuser';
  const outputFile = process.argv[3] || path.join(
    process.env.HOME || '/home/agent',
    'downloads/twitter',
    `${username}-all-tweets.json`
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
    const csvHeader = 'id,created_at,text,retweets,likes,replies,views\n';
    const csvRows = result.tweets.map(t => {
      const text = (t.text || '').replace(/"/g, '""').replace(/\n/g, ' ');
      return `"${t.id}","${t.createdAt}","${text}",${t.retweetCount || 0},${t.likeCount || 0},${t.replyCount || 0},${t.viewCount || 0}`;
    }).join('\n');
    fs.writeFileSync(csvFile, csvHeader + csvRows);
    console.log(`Summary CSV: ${csvFile}`);

  } catch (error) {
    console.error('Fatal error:', error.message);
    process.exit(1);
  }
}

main();
