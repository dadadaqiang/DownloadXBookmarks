// DownloadXBookmarks — Folder enumeration & tweet-to-folder mapping
// Handles X Premium folder structure with graceful degradation for non-Premium users

import { graphqlRequest } from './api.js';
import { parseFolderList, parseFolderTimeline } from './parser.js';
import { upsertFolders, addFolderTweets, getAllFolders } from './db.js';
import { sleep, jitteredDelay, BASE_DELAY_MS } from './utils.js';

/**
 * Fetch all bookmark folders from x.com's BookmarkFoldersSlice endpoint.
 * Returns the list of folders.
 *
 * @param {object} creds
 * @param {object} queryIds
 * @param {AbortSignal} [signal]
 * @returns {Promise<Array>} List of folders
 */
export async function fetchAllFolders({ creds, queryIds, signal }) {
  const foldersOp = queryIds['BookmarkFoldersSlice'];
  if (!foldersOp) {
    console.warn('[DXB] BookmarkFoldersSlice queryId not found — likely a non-Premium account');
    return [];
  }

  const variables = {
    count: 100,
    cursor: null,
  };

  let data;
  try {
    data = await graphqlRequest(
      foldersOp.queryId,
      'BookmarkFoldersSlice',
      variables,
      creds
    );
  } catch (err) {
    // 404 = non-Premium user, graceful degradation
    if (err.status === 404) {
      console.warn('[DXB] BookmarkFoldersSlice not available (non-Premium account)');
      return [];
    }
    // 403 = endpoint changed or not accessible
    if (err.status === 403) {
      console.warn('[DXB] BookmarkFoldersSlice forbidden (non-Premium account)');
      return [];
    }
    throw err;
  }

  const folders = parseFolderList(data);

  if (folders.length > 0) {
    await upsertFolders(folders);
  }

  return folders;
}

/**
 * Fetch all bookmarks within a specific folder via BookmarkFolderTimeline.
 *
 * @param {object} creds
 * @param {object} queryIds
 * @param {string} folderId
 * @param {string} folderName - For progress reporting
 * @param {function} [onProgress] - Callback(bookmarkCount) as tweets are found
 * @param {AbortSignal} [signal]
 * @returns {Promise<number>} Number of bookmarks fetched for this folder
 */
export async function fetchFolderContents({ creds, queryIds, folderId, folderName, onProgress, signal }) {
  const timelineOp = queryIds['BookmarkFolderTimeline'];
  if (!timelineOp) {
    console.warn('[DXB] BookmarkFolderTimeline queryId not found');
    return 0;
  }

  let cursor = null;
  let total = 0;
  let consecutiveEmpty = 0;
  let lastCursorRepeat = 0;
  let prevCursor = null;

  while (true) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

    const variables = {
      count: 100,
      cursor,
      folderId,
    };

    const data = await graphqlRequest(
      timelineOp.queryId,
      'BookmarkFolderTimeline',
      variables,
      creds
    );

    const page = parseFolderTimeline(data);
    const tweets = page.tweets || [];
    const bottomCursor = page.bottomCursor;

    // Dedup cursor check
    if (bottomCursor && bottomCursor === cursor) {
      lastCursorRepeat++;
      if (lastCursorRepeat >= 3) break;
    } else {
      lastCursorRepeat = 0;
    }
    prevCursor = cursor;
    cursor = bottomCursor;

    if (tweets.length > 0) {
      // Save tweet-to-folder mapping
      const tweetIds = tweets.map(t => t.tweet_id);
      await addFolderTweets(folderId, tweetIds);
      total += tweets.length;
      consecutiveEmpty = 0;
      if (onProgress) onProgress(total);
    } else {
      consecutiveEmpty++;
      if (!bottomCursor || consecutiveEmpty >= 5) break;
    }

    // Delay before next page
    await sleep(jitteredDelay(BASE_DELAY_MS));

    if (!bottomCursor) break;
  }

  return total;
}

/**
 * Fetch contents of all folders that have been stored in IndexedDB.
 *
 * @param {object} creds
 * @param {object} queryIds
 * @param {function} [onFolderProgress] - Callback(folderName, bookmarkCount)
 * @param {AbortSignal} [signal]
 * @returns {Promise<object>} Stats { totalFolders, totalBookmarks }
 */
export async function fetchAllFolderContents({ creds, queryIds, onFolderProgress, signal }) {
  const folders = await getAllFolders();
  let totalBookmarks = 0;

  for (const folder of folders) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

    const count = await fetchFolderContents({
      creds,
      queryIds,
      folderId: folder.id,
      folderName: folder.name,
      onProgress: (n) => {
        if (onFolderProgress) onFolderProgress(folder.name, n);
      },
      signal,
    });

    totalBookmarks += count;
  }

  return {
    totalFolders: folders.length,
    totalBookmarks,
  };
}
