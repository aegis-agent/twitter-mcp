#!/usr/bin/env node

const assert = require('assert');
const { spawn } = require('child_process');

const proxySecret = 'proxy-secret-value';
const processUnderTest = spawn('node', ['build/index.js'], {
  env: {
    ...process.env,
    PROXY_URL: `http://user:${proxySecret}@127.0.0.1:3128`,
    TWITTERAPI_API_KEY: 'test-key',
  },
  stdio: ['pipe', 'pipe', 'pipe'],
});

let finished = false;
let stderr = '';
let stdout = '';
let stdoutBuffer = '';
let timeout;

function stop(exitCode, error) {
  if (finished) {
    return;
  }

  finished = true;
  clearTimeout(timeout);
  processUnderTest.kill('SIGINT');

  if (error) {
    console.error(error.stack || String(error));
  }

  process.exitCode = exitCode;
}

processUnderTest.stderr.on('data', (chunk) => {
  stderr += chunk.toString();
});

processUnderTest.stdout.on('data', (chunk) => {
  const text = chunk.toString();
  stdout += text;
  stdoutBuffer += text;
  const lines = stdoutBuffer.split(/\r?\n/);
  stdoutBuffer = lines.pop() || '';

  for (const line of lines) {
    if (!line.trim()) {
      continue;
    }

    try {
      const message = JSON.parse(line);
      if (message.id !== 1) {
        continue;
      }

      assert.ok(Array.isArray(message.result?.tools));
      assert.ok(stderr.includes('Using configured proxy'));
      assert.ok(!stderr.includes(proxySecret));
      assert.ok(!stdout.includes(proxySecret));
      console.log('OK proxy output is redacted and stdout remains protocol-only');
      stop(0);
    } catch (error) {
      stop(1, error);
    }
  }
});

processUnderTest.on('close', () => {
  if (!finished) {
    stop(1, new Error(`MCP server exited before responding. stderr=${stderr.trim()}`));
  }
});

processUnderTest.stdin.write(
  `${JSON.stringify({
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/list',
    params: {},
  })}\n`
);

timeout = setTimeout(() => {
  stop(1, new Error(`Timed out waiting for MCP response. stderr=${stderr.trim()}`));
}, 20000);
