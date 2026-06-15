// DownloadXBookmarks — Pagination & Rate Limiting Fetcher
// Handles cursor-based pagination, retry with backoff, rate limit protection

import { graphqlRequest } from './api.js';
import {
  sleep, jitteredDelay, BASE_DELAY_MS, COOLDOWN_MS,
  MAX_RETRIES, RETRYABLE_STATUSES, MAX_CONSECUTIVE_EMPTY
} from './utils.js';
import { parseBookmarksPage } from './parser.js';
import { upsertBookmarks } from './db.js';

/**
 * Fetch all bookmarks for a given cursor-based pagination session.
 * Calls onProgress callback with stats after each page.
 *
 * @param {object} creds - Credentials for authentication
 * @param {object} queryIds - Query ID map { operationName: { queryId } }
 * @param {number} [maxPages=0] - Max pages to fetch (0 = unlimited)
 * @param {function} [onProgress] - Callback(stats) after each page
 * @param {AbortSignal} [signal] - AbortSignal to cancel
 * @returns {Promise<number>} Total bookmarks fetched
 */
export async function fetchAllBookmarks({ creds, queryIds, maxPages = 0, onProgress, signal }) {
  const bookmarksOp = queryIds['Bookmarks'];
  if (!bookmarksOp) {
    throw new Error('Bookmarks queryId not found. Visit x.com first to capture it.');
  }

  const stats = {
    totalBookmarks: 0,
    totalPages: 0,
    consecutiveEmpty: 0,
    lastCursor: null,
    lastCursorRepeat: 0,
    prevCursor: null,
  };

  let cursor = null;
  let done = false;

  while (!done) {
    // Check abort
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

    // Check max pages
    if (maxPages > 0 && stats.totalPages >= maxPages) break;

    const variables = {
      count: 100,
      includePromotedContent: false,
      ...(cursor ? { cursor } : {}),
    };

    let data;
    try {
      data = await fetchWithRetry(
        () => graphqlRequest(
          bookmarksOp.queryId,
          'Bookmarks',
          variables,
          creds
        ),
        { signal }
      );
    } catch (err) {
      if (err.name === 'AbortError') throw err;
      // If we've had success already and now hit a terminal error, stop gracefully
      if (stats.totalPages > 0 && err.status === 400) break;
      throw err;
    }

    stats.totalPages++;

    const page = parseBookmarksPage(data);
    const tweets = page.tweets || [];
    const bottomCursor = page.bottomCursor;

    // Update cursor tracking for dedup
    stats.prevCursor = stats.lastCursor;
    stats.lastCursor = bottomCursor;

    // Check for repeated cursor (infinite loop detection)
    if (bottomCursor && bottomCursor === cursor) {
      stats.lastCursorRepeat++;
      if (stats.lastCursorRepeat >= 3) {
        console.warn('[DXB] Same cursor repeated 3 times, stopping pagination');
        break;
      }
    } else {
      stats.lastCursorRepeat = 0;
    }

    // Store bookmarks
    if (tweets.length > 0) {
      await upsertBookmarks(tweets);
      stats.totalBookmarks += tweets.length;
      stats.consecutiveEmpty = 0;
    } else {
      stats.consecutiveEmpty++;
      // If no tweets but we have a cursor, keep going (could be empty page)
      // But if no cursor at all, we're done
      if (!bottomCursor) break;
      if (stats.consecutiveEmpty >= MAX_CONSECUTIVE_EMPTY) {
        console.warn('[DXB] Too many consecutive empty pages, stopping');
        break;
      }
    }

    // Update cursor
    cursor = bottomCursor;

    // Report progress
    if (onProgress) onProgress({ ...stats });

    // Rate limit delay
    const delay = jitteredDelay(BASE_DELAY_MS);
    await sleepPromise(delay, signal);
  }

  return stats.totalBookmarks;
}

/**
 * Fetch a single request with retry logic (419/429 backoff, cooldown)
 */
export async function fetchWithRetry(fn, { signal } = {}) {
  let lastError;

  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    try {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      return await fn();
    } catch (err) {
      lastError = err;

      // Don't retry non-retryable errors
      if (err.status && !RETRYABLE_STATUSES.has(err.status)) {
        throw err;
      }

      // On last attempt, throw
      if (attempt === MAX_RETRIES - 1) throw err;

      // Rate limit cooldown for 429
      if (err.status === 429) {
        console.warn(`[DXB] Rate limited (429), cooling down for ${COOLDOWN_MS / 1000}s`);
        await sleepPromise(COOLDOWN_MS, signal);
      } else {
        // Exponential backoff: 2^attempt * base delay
        const backoff = Math.pow(2, attempt) * 5000;
        console.warn(`[DXB] Request failed (${err.status || err.message}), retry ${attempt + 1}/${MAX_RETRIES} in ${backoff}ms`);
        await sleepPromise(backoff, signal);
      }
    }
  }

  throw lastError;
}

function sleepPromise(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException('Aborted', 'AbortError'));
    const timer = setTimeout(resolve, ms);
    if (signal) {
      signal.addEventListener('abort', () => {
        clearTimeout(timer);
        reject(new DOMException('Aborted', 'AbortError'));
      }, { once: true });
    }
  });
}
