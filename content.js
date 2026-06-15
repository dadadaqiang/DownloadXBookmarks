// DownloadXBookmarks — Content Script
// Extracts twid cookie at document_start to identify user

const STORAGE_PREFIX = 'dxb_';

function extractTwid() {
  try {
    const cookies = document.cookie.split(';');
    for (const c of cookies) {
      const [name, ...rest] = c.trim().split('=');
      if (name === 'twid') {
        const value = rest.join('=');
        // Format: u%3D{numeric_id}
        const match = decodeURIComponent(value).match(/^u=(\d+)$/);
        if (match) {
          return match[1];
        }
      }
    }
  } catch (e) {
    console.warn('[DXB] Failed to read twid cookie:', e);
  }
  return null;
}

const userId = extractTwid();
if (userId) {
  chrome.storage.local.set({ [STORAGE_PREFIX + 'userId']: userId });
}
