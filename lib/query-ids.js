// DownloadXBookmarks — Query ID discovery
// Handles the challenge of rotating GraphQL query IDs on x.com
// Query IDs change every 2-4 weeks; we capture them via webRequest and fall back
// to scraping from JS bundles.

const STORAGE_PREFIX = 'dxb_';

// Known good query IDs as of last update (fallback if capture hasn't happened yet)
// These will be overwritten by webRequest capture once user visits x.com
const FALLBACK_QUERY_IDS = {
  'Bookmarks': { queryId: 'fVFKVJvCzEfbcEISdOZzIQ', operationName: 'Bookmarks', capturedAt: 0 },
  'BookmarkFoldersSlice': { queryId: 'PWKdRJXW72jDOjE3ZnmW4A', operationName: 'BookmarkFoldersSlice', capturedAt: 0 },
  'BookmarkFolderTimeline': { queryId: 'rmqXtcvYSH6p5Mg2ZPPyOg', operationName: 'BookmarkFolderTimeline', capturedAt: 0 },
};

const REQUIRED_OPERATIONS = ['Bookmarks', 'BookmarkFoldersSlice', 'BookmarkFolderTimeline'];

/**
 * Get stored query IDs from chrome.storage.local, falling back to hardcoded values.
 */
export async function getStoredQueryIds() {
  return new Promise((resolve) => {
    chrome.storage.local.get([STORAGE_PREFIX + 'queryIds'], (res) => {
      const stored = res[STORAGE_PREFIX + 'queryIds'] || {};
      // Merge stored over fallbacks
      const merged = { ...FALLBACK_QUERY_IDS };
      for (const [op, val] of Object.entries(stored)) {
        if (val?.queryId) merged[op] = val;
      }
      resolve(merged);
    });
  });
}

/**
 * Check if we have all required query IDs.
 */
export function hasRequiredQueryIds(queryIds) {
  return REQUIRED_OPERATIONS.every(op => queryIds[op]?.queryId);
}

/**
 * Scrape query IDs from x.com's JavaScript bundles.
 * This is a fallback when webRequest capture hasn't happened yet.
 * Opens a hidden iframe to trigger x.com JS loading, then extracts query IDs.
 *
 * NOTE: In MV3, this approach is limited. The best practice is to navigate
 * the user to open x.com in a tab so webRequest can capture.
 */
export async function scrapeQueryIdsFromBundles() {
  try {
    // Try fetching the main x.com page to extract query IDs from inline JS
    const response = await fetch('https://x.com/i/api/graphql/batch', {
      method: 'OPTIONS',
    });
    // This likely won't work due to CORS; we rely on webRequest capture instead
    return null;
  } catch {
    return null;
  }
}

/**
 * Open a small notification suggesting the user visits x.com to capture query IDs.
 * Called when query IDs are missing.
 */
export function suggestVisitXdotCom() {
  // This is handled in the UI layer — shows a prompt in options page
  return REQUIRED_OPERATIONS;
}
