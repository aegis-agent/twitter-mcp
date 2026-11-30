#!/usr/bin/env node
/*
  Offline unit tests for src/readTools.ts (no API key, no network).
  Run after `npm run build`:  node scripts/test-read-tools.js
*/

const assert = require('assert');
const { buildReadTools, fetchPages, parseUserIds, MAX_BATCH_USER_IDS } = require('../build/readTools.js');

let failures = 0;
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

function fakeRequest(pages) {
  const calls = [];
  const fn = async (endpoint, params) => {
    calls.push({ endpoint, params });
    const page = pages[calls.length - 1];
    if (page instanceof Error) throw page;
    return page;
  };
  fn.calls = calls;
  return fn;
}

function toolsWith(request) {
  return new Map(buildReadTools(request).map((t) => [t.tool.name, t]));
}

async function rejectsInvalid(promise, re) {
  // McpError with ErrorCode.InvalidParams (-32602)
  await assert.rejects(promise, (e) => e && e.code === -32602 && re.test(e.message));
}

const parse = (res) => JSON.parse(res.content[0].text);

test('parseUserIds accepts string and array, trims and dedupes', () => {
  assert.deepStrictEqual(parseUserIds(' 12, 13 ,12'), ['12', '13']);
  assert.deepStrictEqual(parseUserIds(['12', 13]), ['12', '13']);
});

test('parseUserIds rejects > max, empty and non-numeric', () => {
  const many = Array.from({ length: MAX_BATCH_USER_IDS + 1 }, (_, i) => String(i + 1));
  assert.throws(() => parseUserIds(many), /at most 100/);
  assert.throws(() => parseUserIds(''), /at least one/);
  assert.throws(() => parseUserIds('12,jack'), /invalid: jack/);
  assert.throws(() => parseUserIds(undefined), /required/);
});

test('every tool description carries the untrusted-data warning', () => {
  for (const { tool } of buildReadTools(async () => ({}))) {
    assert.match(tool.description, /untrusted/, tool.name);
  }
});

test('paginated tools expose cursor + max_pages', () => {
  const paged = ['get_user_subscriptions', 'get_tweet_replies_v2', 'get_user_timeline', 'get_user_follower_ids',
    'get_list_tweets', 'get_list_timeline', 'get_list_members', 'get_list_followers', 'get_community_tweets',
    'get_community_members', 'get_community_moderators', 'search_all_community_tweets'];
  const tools = toolsWith(async () => ({}));
  for (const n of paged) {
    const props = tools.get(n).tool.inputSchema.properties;
    assert.ok(props.cursor && props.max_pages, n);
  }
});

test('fetchPages fetches one page by default and returns cursor fields', async () => {
  const req = fakeRequest([{ tweets: [1, 2], has_next_page: true, next_cursor: 'c1', status: 'success' }]);
  const out = await fetchPages(req, '/x', { a: 1 }, 'tweets', 1);
  assert.strictEqual(req.calls.length, 1);
  assert.deepStrictEqual(req.calls[0].params, { a: 1 });
  assert.deepStrictEqual(out.tweets, [1, 2]);
  assert.strictEqual(out.has_next_page, true);
  assert.strictEqual(out.next_cursor, 'c1');
  assert.strictEqual(out.status, 'success');
});

test('fetchPages follows cursors up to max_pages and stops at last page', async () => {
  const req = fakeRequest([
    { tweets: [1], has_next_page: true, next_cursor: 'c1' },
    { tweets: [2], has_next_page: false, next_cursor: '' },
    { tweets: [3], has_next_page: false },
  ]);
  const out = await fetchPages(req, '/x', {}, 'tweets', 5, 'c0', 0);
  assert.strictEqual(req.calls.length, 2);
  assert.strictEqual(req.calls[0].params.cursor, 'c0');
  assert.strictEqual(req.calls[1].params.cursor, 'c1');
  assert.deepStrictEqual(out.tweets, [1, 2]);
  assert.strictEqual(out.pages_fetched, 2);
  assert.strictEqual(out.has_next_page, false);
});

test('fetchPages hoists items nested under data (tweet_timeline live shape)', async () => {
  const req = fakeRequest([{ status: 'success', data: { tweets: [1, 2] }, has_next_page: true, next_cursor: 'c' }]);
  const out = await fetchPages(req, '/x', {}, 'tweets', 1);
  assert.deepStrictEqual(out.tweets, [1, 2]);
  assert.strictEqual(out.data, undefined);
  assert.strictEqual(out.result_count, 2);
});

test('get_community_moderators reads live "moderators" key and spec "members" key', async () => {
  for (const key of ['moderators', 'members']) {
    const req = fakeRequest([{ status: 'success', [key]: [{ id: 'm' }], has_next_page: false, next_cursor: '' }]);
    const out = parse(await toolsWith(req).get('get_community_moderators').handler({ community_id: '1' }));
    assert.deepStrictEqual(out.moderators, [{ id: 'm' }], key);
    assert.strictEqual(out.members, undefined, key);
  }
});

test('fetchPages respects max_pages bound', async () => {
  const page = { tweets: [1], has_next_page: true, next_cursor: 'c' };
  const req = fakeRequest([page, page, page, page]);
  const out = await fetchPages(req, '/x', {}, 'tweets', 3, undefined, 0);
  assert.strictEqual(req.calls.length, 3);
  assert.strictEqual(out.has_next_page, true);
  assert.strictEqual(out.next_cursor, 'c');
});

test('fetchPages returns partial results when a later page fails', async () => {
  const req = fakeRequest([{ tweets: [1], has_next_page: true, next_cursor: 'c1' }, new Error('boom')]);
  const out = await fetchPages(req, '/x', {}, 'tweets', 2, undefined, 0);
  assert.strictEqual(out.status, 'partial');
  assert.match(out.error, /boom/);
  assert.deepStrictEqual(out.tweets, [1]);
  assert.strictEqual(out.next_cursor, 'c1');
});

test('get_user_subscriptions requires numeric user_id and maps to userId', async () => {
  const req = fakeRequest([{ users: [], has_next_page: false, next_cursor: '', status: 'success' }]);
  const tools = toolsWith(req);
  await rejectsInvalid(tools.get('get_user_subscriptions').handler({ user_id: 'jack' }), /numeric/);
  await tools.get('get_user_subscriptions').handler({ user_id: '12' });
  assert.deepStrictEqual(req.calls[0], { endpoint: '/user/subscriptions', params: { userId: '12' } });
});

test('get_users_by_ids joins ids and enforces cap', async () => {
  const req = fakeRequest([{ users: [{}, {}], status: 'success' }]);
  const tools = toolsWith(req);
  const many = Array.from({ length: 101 }, (_, i) => String(i + 1)).join(',');
  await rejectsInvalid(tools.get('get_users_by_ids').handler({ user_ids: many }), /at most 100/);
  const hundred = Array.from({ length: 100 }, (_, i) => String(i + 1));
  assert.strictEqual(parseUserIds(hundred).length, 100);
  await tools.get('get_users_by_ids').handler({ user_ids: ['12', '13'] });
  assert.deepStrictEqual(req.calls[0], { endpoint: '/user/batch_info_by_ids', params: { userIds: '12,13' } });
});

test('get_user_follower_ids needs username or user_id; validates count', async () => {
  const req = fakeRequest([{ ids: ['1'], has_next_page: false, next_cursor: '' }]);
  const tools = toolsWith(req);
  await rejectsInvalid(tools.get('get_user_follower_ids').handler({}), /Either 'username' or 'user_id'/);
  await rejectsInvalid(tools.get('get_user_follower_ids').handler({ username: 'jack', count: 10 }), /count/);
  const out = parse(await tools.get('get_user_follower_ids').handler({ username: '@jack', count: 50 }));
  assert.deepStrictEqual(req.calls[0].params, { userName: 'jack', count: 50 });
  assert.deepStrictEqual(out.ids, ['1']);
});

test('get_tweet_replies_v2 maps params and validates query_type', async () => {
  const req = fakeRequest([{ tweets: [], has_next_page: false }]);
  const tools = toolsWith(req);
  await rejectsInvalid(tools.get('get_tweet_replies_v2').handler({ tweet_id: '1', query_type: 'Top' }), /query_type/);
  await tools.get('get_tweet_replies_v2').handler({ tweet_id: '1', query_type: 'Latest', cursor: 'abc' });
  assert.deepStrictEqual(req.calls[0], { endpoint: '/tweet/replies/v2', params: { tweetId: '1', queryType: 'Latest', cursor: 'abc' } });
});

test('max_pages is bounded', async () => {
  const tools = toolsWith(fakeRequest([]));
  await rejectsInvalid(tools.get('get_community_tweets').handler({ community_id: '1', max_pages: 11 }), /max_pages/);
  await rejectsInvalid(tools.get('get_community_tweets').handler({ community_id: '1', max_pages: 0 }), /max_pages/);
});

test('search_all_community_tweets defaults queryType to Latest', async () => {
  const req = fakeRequest([{ tweets: [], has_next_page: false }]);
  await toolsWith(req).get('search_all_community_tweets').handler({ query: 'ai' });
  assert.deepStrictEqual(req.calls[0].params, { query: 'ai', queryType: 'Latest' });
});

(async () => {
  for (const [name, fn] of tests) {
    try {
      await fn();
      console.log(`PASS ${name}`);
    } catch (e) {
      failures++;
      console.error(`FAIL ${name}\n  ${e && e.stack ? e.stack : e}`);
    }
  }
  console.log(failures ? `${failures} failed` : `OK (${tests.length} tests)`);
  process.exit(failures ? 1 : 0);
})();
