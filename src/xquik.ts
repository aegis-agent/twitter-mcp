import axios from 'axios';

const DEFAULT_XQUIK_BASE_URL = 'https://xquik.com';
const XQUIK_SEARCH_PATH = '/api/v1/x/tweets/search';

type JsonObject = Record<string, unknown>;

interface XquikSearchPayload extends JsonObject {
  has_next_page?: boolean;
  meta: JsonObject;
  next_cursor?: string;
  status: unknown;
  tweets: unknown[];
}

function asRecord(value: unknown): JsonObject | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as JsonObject;
  }

  return undefined;
}

function findTweetArray(payload: unknown): unknown[] {
  if (Array.isArray(payload)) {
    return payload;
  }

  const root = asRecord(payload);
  const data = asRecord(root?.data);
  const result = asRecord(root?.result);
  const candidates = [
    root?.tweets,
    root?.items,
    root?.results,
    root?.data,
    data?.tweets,
    data?.items,
    data?.results,
    result?.tweets,
    result?.items,
    result?.results,
    result?.data,
  ];

  for (const candidate of candidates) {
    if (Array.isArray(candidate)) {
      return candidate;
    }
  }

  return [];
}

function normalizeXquikSearchPayload(payload: unknown): XquikSearchPayload {
  const root = asRecord(payload) ?? {};
  const data = asRecord(root.data);
  const meta = {
    ...(asRecord(root.meta) ?? {}),
    ...(asRecord(data?.meta) ?? {}),
  };
  const tweets = findTweetArray(payload);
  const nextCursor =
    root.next_cursor ??
    root.nextCursor ??
    data?.next_cursor ??
    data?.nextCursor ??
    meta.next_cursor ??
    meta.nextCursor;
  const hasNextPage =
    root.has_next_page ??
    root.hasNextPage ??
    data?.has_next_page ??
    data?.hasNextPage ??
    (typeof nextCursor === 'string' && nextCursor.length > 0 ? true : undefined);

  return {
    status: root.status ?? data?.status ?? 'success',
    tweets,
    meta: {
      ...meta,
      result_count:
        meta.result_count ??
        meta.resultCount ??
        root.result_count ??
        root.resultCount ??
        tweets.length,
    },
    ...(typeof hasNextPage === 'boolean' ? { has_next_page: hasNextPage } : {}),
    ...(typeof nextCursor === 'string' && nextCursor.length > 0
      ? { next_cursor: nextCursor }
      : {}),
  };
}

function xquikHeaders(apiKey: string): Record<string, string> {
  if (!apiKey) {
    throw new Error('XQUIK_API_KEY is required when X_READ_BACKEND=xquik');
  }

  if (apiKey.startsWith('xq_')) {
    return { 'x-api-key': apiKey };
  }

  return { Authorization: `Bearer ${apiKey}` };
}

function mapResultTypeToXquikQueryType(resultType?: string): string {
  return resultType === 'popular' ? 'Top' : 'Latest';
}

function shouldUseXquikRead(
  selectedBackend: string,
  defaultApiKey: string,
  xquikApiKey: string
): boolean {
  if (selectedBackend === 'xquik' || selectedBackend === 'hermes') {
    return true;
  }

  if (selectedBackend === 'twitterapi' || selectedBackend === 'twitterapi.io') {
    return false;
  }

  return !defaultApiKey && Boolean(xquikApiKey);
}

async function searchXquik(
  apiKey: string,
  baseUrl: string,
  query: string,
  limit: number,
  queryType: string = 'Latest',
  cursor?: string
): Promise<XquikSearchPayload> {
  const params: Record<string, number | string> = {
    q: query,
    limit: Math.min(limit, 100),
    queryType,
  };
  if (cursor) {
    params.cursor = cursor;
  }

  try {
    const response = await axios.get(`${baseUrl}${XQUIK_SEARCH_PATH}`, {
      headers: xquikHeaders(apiKey),
      params,
      timeout: 30000,
    });

    return normalizeXquikSearchPayload(response.data);
  } catch (error) {
    if (!axios.isAxiosError(error)) {
      throw error;
    }

    const responseData = asRecord(error.response?.data);
    const responseError = responseData?.error;
    const errorMessage = typeof responseError === 'string' ? responseError : error.message;
    throw new Error(`Xquik API error (${error.response?.status ?? 500}): ${errorMessage}`);
  }
}

export {
  DEFAULT_XQUIK_BASE_URL,
  mapResultTypeToXquikQueryType,
  searchXquik,
  shouldUseXquikRead,
};
export type { XquikSearchPayload };
