// DownloadXBookmarks — IndexedDB persistence layer via Dexie
// Tables: bookmarks (key=tweet_id), folders (key=id), folder_tweets (composite key), export_state

import Dexie from '../vendor/dexie.mjs';

const db = new Dexie('dxb_archive');

db.version(1).stores({
  bookmarks: '&tweet_id, author.screen_name, created_at, metrics.likes, metrics.retweets',
  folders: '&id, name, sort_order',
  folder_tweets: '&[folder_id+tweet_id], folder_id, tweet_id',
  export_state: '&key',
});

/**
 * Upsert multiple bookmarks into IndexedDB.
 * @param {Array} tweets - Array of normalized tweet objects
 */
export async function upsertBookmarks(tweets) {
  if (!tweets || tweets.length === 0) return;
  const tx = db.transaction('rw', db.bookmarks, async () => {
    for (const tweet of tweets) {
      await db.bookmarks.put(tweet);
    }
  });
  return tx;
}

/**
 * Get all bookmarks from IndexedDB.
 * @returns {Promise<Array>}
 */
export async function getAllBookmarks() {
  return db.bookmarks.toArray();
}

/**
 * Get bookmark count.
 */
export async function getBookmarkCount() {
  return db.bookmarks.count();
}

/**
 * Upsert folders.
 * @param {Array} folders - Array of { id, name, bookmark_count, sort_order }
 */
export async function upsertFolders(folders) {
  if (!folders || folders.length === 0) return;
  const tx = db.transaction('rw', db.folders, async () => {
    for (const f of folders) {
      await db.folders.put(f);
    }
  });
  return tx;
}

/**
 * Get all folders.
 */
export async function getAllFolders() {
  return db.folders.toArray();
}

/**
 * Save tweet-to-folder mapping.
 * @param {string} folderId
 * @param {string} tweetId
 */
export async function addFolderTweet(folderId, tweetId) {
  return db.folder_tweets.put({ folder_id: folderId, tweet_id: tweetId });
}

/**
 * Batch save tweet-to-folder mappings.
 * @param {string} folderId
 * @param {Array<string>} tweetIds
 */
export async function addFolderTweets(folderId, tweetIds) {
  if (!tweetIds || tweetIds.length === 0) return;
  const tx = db.transaction('rw', db.folder_tweets, async () => {
    for (const tweetId of tweetIds) {
      await db.folder_tweets.put({ folder_id: folderId, tweet_id: tweetId });
    }
  });
  return tx;
}

/**
 * Build a map of tweet_id → [folder_ids].
 * @returns {Promise<Map<string, string[]>>}
 */
export async function buildFolderMap() {
  const mappings = await db.folder_tweets.toArray();
  const map = new Map();
  for (const m of mappings) {
    if (!map.has(m.tweet_id)) map.set(m.tweet_id, []);
    map.get(m.tweet_id).push(m.folder_id);
  }
  return map;
}

/**
 * Save export state (for resume/pause).
 * @param {object} state - { phase, cursor, folderIndex, page, totalBookmarks, ... }
 */
export async function saveExportState(state) {
  return db.export_state.put({ key: 'current', ...state, updatedAt: Date.now() });
}

/**
 * Get current export state.
 */
export async function getExportState() {
  return db.export_state.get('current');
}

/**
 * Clear export state.
 */
export async function clearExportState() {
  return db.export_state.delete('current');
}

/**
 * Clear all data from all tables.
 */
export async function clearAllData() {
  const tx = db.transaction('rw', [db.bookmarks, db.folders, db.folder_tweets, db.export_state], async () => {
    await db.bookmarks.clear();
    await db.folders.clear();
    await db.folder_tweets.clear();
    await db.export_state.clear();
  });
  return tx;
}

export { db };
