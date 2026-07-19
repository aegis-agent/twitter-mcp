#!/usr/bin/env node
/*
  Lightweight regression test for the twitterapi.io MCP server.

  Purpose: prevent regressions in get_tweet_by_id (tweet_id vs tweet_ids).

  Usage:
    TWITTERAPI_API_KEY=... node scripts/regression-test-get-tweet-by-id.js
    # or
    TWITTERAPI_API_KEY=... npm run test:get-tweet-by-id

  Exit codes:
    0 = pass
    1 = fail
    2 = misconfigured env
*/

const { spawn } = require('child_process');

const KEY = process.env.TWITTERAPI_API_KEY;
if (!KEY) {
  console.error('Missing TWITTERAPI_API_KEY');
  process.exit(2);
}

// Public tweet ids used for sanity checks.
// If these ever disappear, update them.
const TWEET_IDS = [
  '2015548504194654707',
  '2016015291118190799',
];

function callTool(tweetId) {
  return new Promise((resolve, reject) => {
    const proc = spawn('node', ['build/index.js'], {
      env: { ...process.env, TWITTERAPI_API_KEY: KEY },
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let buf = '';
    let stderr = '';
    let done = false;

    const kill = () => {
      try { proc.kill('SIGINT'); } catch {}
      setTimeout(() => { try { proc.kill('SIGKILL'); } catch {} }, 500);
    };

    const finishOk = (payload) => {
      if (done) return;
      done = true;
      kill();
      resolve(payload);
    };

    const finishErr = (err) => {
      if (done) return;
      done = true;
      kill();
      reject(err);
    };

    proc.stderr.on('data', (d) => (stderr += d.toString()));

    proc.stdout.on('data', (d) => {
      buf += d.toString();
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() || '';

      for (const line of lines) {
        const s = line.trim();
        if (!s) continue;
        let msg;
        try {
          msg = JSON.parse(s);
        } catch {
          continue;
        }

        if (msg.id !== 1) continue;

        if (msg.error) {
          return finishErr(new Error(`MCP error: ${JSON.stringify(msg.error)} stderr=${stderr.trim()}`));
        }

        const contentText = msg?.result?.content?.[0]?.text;
        if (!contentText) {
          return finishErr(new Error(`missing result.content[0].text msg=${JSON.stringify(msg).slice(0, 500)}`));
        }

        let payload;
        try {
          payload = JSON.parse(contentText);
        } catch {
          return finishErr(new Error(`tool payload was not JSON. first_200=${contentText.slice(0, 200)}`));
        }

        return finishOk(payload);
      }
    });

    const req = {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'get_tweet_by_id',
        arguments: { tweet_id: tweetId },
      },
    };

    proc.stdin.write(JSON.stringify(req) + '\n');

    const timer = setTimeout(() => {
      finishErr(new Error(`timeout waiting for response for tweet_id=${tweetId}`));
    }, 20000);

    proc.on('close', () => {
      clearTimeout(timer);
      if (!done) finishErr(new Error(`process exited without response. stderr=${stderr.trim()}`));
    });
  });
}

(async () => {
  try {
    for (const id of TWEET_IDS) {
      const payload = await callTool(id);
      const tweet = payload?.tweets?.[0];
      if (!tweet || String(tweet.id) !== String(id)) {
        console.error('FAIL: unexpected payload for tweet id', id);
        console.error(JSON.stringify(payload, null, 2).slice(0, 2000));
        process.exit(1);
      }
      if (payload.status && payload.status !== 'success') {
        console.error('FAIL: payload.status not success', payload.status);
        process.exit(1);
      }
      console.log(`PASS get_tweet_by_id ${id}`);
    }

    console.log('OK');
    process.exit(0);
  } catch (e) {
    console.error('FAIL', e?.stack || String(e));
    process.exit(1);
  }
})();
