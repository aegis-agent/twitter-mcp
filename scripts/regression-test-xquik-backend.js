#!/usr/bin/env node
/*
  Regression test for the optional Xquik read backend.

  It runs the MCP server against a local HTTP mock so no real credentials or
  external network calls are required.
*/

const assert = require('assert');
const { spawn } = require('child_process');
const http = require('http');

const requests = [];

const mockServer = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  requests.push({
    headers: req.headers,
    pathname: url.pathname,
    params: url.searchParams,
  });

  if (url.pathname !== '/api/v1/x/tweets/search') {
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'not found' }));
    return;
  }

  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({
    data: [
      {
        id: '123',
        text: `result for ${url.searchParams.get('q')}`,
      },
    ],
    meta: {
      next_cursor: url.searchParams.get('cursor') ? '' : 'next-page',
    },
  }));
});

function callTool(baseUrl, name, args) {
  return new Promise((resolve, reject) => {
    const proc = spawn('node', ['build/index.js'], {
      env: {
        ...process.env,
        XQUIK_API_KEY: 'xq_test',
        TWITTERAPI_API_KEY: '',
        X_READ_BACKEND: 'xquik',
        XQUIK_BASE_URL: baseUrl,
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    let done = false;
    let timer;

    const kill = () => {
      try {
        proc.kill('SIGINT');
      } catch {}
      setTimeout(() => {
        try {
          proc.kill('SIGKILL');
        } catch {}
      }, 500);
    };

    const finish = (callback, value) => {
      if (done) {
        return;
      }
      done = true;
      clearTimeout(timer);
      kill();
      callback(value);
    };

    proc.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });

    proc.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
      const lines = stdout.split(/\r?\n/);
      stdout = lines.pop() || '';

      for (const line of lines) {
        if (!line.trim()) {
          continue;
        }

        let msg;
        try {
          msg = JSON.parse(line);
        } catch {
          continue;
        }

        if (msg.id !== 1) {
          continue;
        }

        if (msg.error) {
          finish(reject, new Error(`MCP error: ${JSON.stringify(msg.error)} stderr=${stderr.trim()}`));
          return;
        }

        const text = msg?.result?.content?.[0]?.text;
        if (!text) {
          finish(reject, new Error(`Missing text result: ${JSON.stringify(msg).slice(0, 500)}`));
          return;
        }

        finish(resolve, JSON.parse(text));
        return;
      }
    });

    const req = {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name,
        arguments: args,
      },
    };

    proc.stdin.write(`${JSON.stringify(req)}\n`);

    timer = setTimeout(() => {
      finish(reject, new Error(`timeout waiting for ${name}. stderr=${stderr.trim()}`));
    }, 20000);

    proc.on('close', () => {
      if (!done) {
        finish(reject, new Error(`process exited without response. stderr=${stderr.trim()}`));
      }
    });
  });
}

mockServer.listen(0, '127.0.0.1', async () => {
  try {
    const address = mockServer.address();
    const baseUrl = `http://127.0.0.1:${address.port}`;

    const searchPayload = await callTool(baseUrl, 'search_tweets', {
      query: 'ai agents',
      count: 7,
      result_type: 'popular',
    });
    assert.strictEqual(searchPayload.tweets[0].id, '123');
    assert.strictEqual(searchPayload.meta.result_count, 1);

    const advancedPayload = await callTool(baseUrl, 'advanced_search', {
      query: 'from:openai',
      query_type: 'Top',
      cursor: 'abc',
    });
    assert.strictEqual(advancedPayload.tweets[0].text, 'result for from:openai');

    assert.strictEqual(requests.length, 2);
    assert.strictEqual(requests[0].pathname, '/api/v1/x/tweets/search');
    assert.strictEqual(requests[0].headers['x-api-key'], 'xq_test');
    assert.strictEqual(requests[0].params.get('q'), 'ai agents');
    assert.strictEqual(requests[0].params.get('limit'), '7');
    assert.strictEqual(requests[0].params.get('queryType'), 'Top');

    assert.strictEqual(requests[1].params.get('q'), 'from:openai');
    assert.strictEqual(requests[1].params.get('queryType'), 'Top');
    assert.strictEqual(requests[1].params.get('cursor'), 'abc');

    console.log('OK Xquik backend');
    mockServer.close(() => process.exit(0));
  } catch (error) {
    console.error(error?.stack || String(error));
    mockServer.close(() => process.exit(1));
  }
});
