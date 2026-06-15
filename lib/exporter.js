// DownloadXBookmarks — Export assembly & download
// Reads from IndexedDB and generates JSON / CSV / Markdown files

import { getAllBookmarks, getAllFolders, buildFolderMap } from './db.js';
import { escapeCSV, escapeJSON, formatNumber } from './utils.js';

/**
 * Assemble the full export object from IndexedDB.
 * Cross-references tweets with folder mappings.
 *
 * @returns {Promise<object>} Full export object
 */
export async function assembleExport() {
  const [bookmarks, folders, folderMap] = await Promise.all([
    getAllBookmarks(),
    getAllFolders(),
    buildFolderMap(),
  ]);

  // Annotate each bookmark with its folder IDs
  const annotatedBookmarks = bookmarks.map(tweet => {
    const fids = folderMap.get(tweet.tweet_id) || [];
    return {
      ...tweet,
      folders: fids,
    };
  });

  const stats = {
    total_bookmarks: bookmarks.length,
    total_folders: folders.length,
    bookmarks_in_folders: folderMap.size,
    exported_at: new Date().toISOString(),
  };

  return {
    export_metadata: {
      tool: 'DownloadXBookmarks',
      version: chrome.runtime?.getManifest?.()?.version || '0.1.0',
      exported_at: stats.exported_at,
      stats,
    },
    folders: folders.map(f => ({
      id: f.id,
      name: f.name,
      bookmark_count: f.bookmark_count,
    })),
    bookmarks: annotatedBookmarks,
  };
}

/**
 * Download data as JSON file using chrome.downloads API.
 * Falls back to Blob + object URL if chrome.downloads is unavailable.
 */
export function downloadJSON(exportObj, filename = 'x-bookmarks.json') {
  try {
    // Handle U+2028/U+2029 which cause JSON.parse errors in some contexts
    const json = JSON.stringify(exportObj, null, 2)
      .replace(/\u2028/g, '\\u2028')
      .replace(/\u2029/g, '\\u2029');

    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    downloadBlob(blob, filename);
  } catch (e) {
    console.error('[DXB] Failed to generate JSON:', e);
    throw e;
  }
}

/**
 * Download data as CSV file.
 * Flattens bookmarks into rows (one per bookmark).
 * Folder names are joined with "; ".
 */
export function downloadCSV(exportObj, filename = 'x-bookmarks.csv') {
  const { bookmarks, folders } = exportObj;

  const folderNameMap = new Map();
  for (const f of folders) {
    folderNameMap.set(f.id, f.name);
  }

  // CSV headers
  const headers = [
    'tweet_id',
    'created_at',
    'full_text',
    'author_screen_name',
    'author_name',
    'author_verified',
    'likes',
    'retweets',
    'replies',
    'bookmarks',
    'views',
    'urls',
    'hashtags',
    'mentions',
    'media_urls',
    'folders',
    'lang',
    'in_reply_to_user_id',
    'quoted_tweet_id',
  ];

  const rows = bookmarks.map(tweet => {
    const tweetUrl = `https://x.com/${escapeCSV(tweet.author?.screen_name || '')}/status/${tweet.tweet_id}`;
    const urls = (tweet.entities?.urls || []).map(u => u.expanded_url).join('; ');
    const hashtags = (tweet.entities?.hashtags || []).join('; ');
    const mentions = (tweet.entities?.mentions || []).map(m => '@' + m.screen_name).join('; ');
    const mediaUrls = (tweet.media || []).map(m => m.url).join('; ');
    const folderNames = (tweet.folders || []).map(fid => folderNameMap.get(fid) || fid).join('; ');
    const quotedTweetId = tweet.quoted_tweet?.tweet_id || '';

    return [
      escapeCSV(tweet.tweet_id),
      escapeCSV(tweet.created_at),
      escapeCSV(tweet.full_text),
      escapeCSV(tweet.author?.screen_name || ''),
      escapeCSV(tweet.author?.name || ''),
      tweet.author?.verified ? 'yes' : 'no',
      tweet.metrics?.likes ?? 0,
      tweet.metrics?.retweets ?? 0,
      tweet.metrics?.replies ?? 0,
      tweet.metrics?.bookmarks ?? 0,
      tweet.metrics?.views ?? '',
      escapeCSV(urls),
      escapeCSV(hashtags),
      escapeCSV(mentions),
      escapeCSV(mediaUrls),
      escapeCSV(folderNames),
      escapeCSV(tweet.lang || ''),
      escapeCSV(tweet.in_reply_to_user_id || ''),
      escapeCSV(quotedTweetId),
    ].join(',');
  });

  const csv = '\ufeff' + headers.join(',') + '\n' + rows.join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  downloadBlob(blob, filename);
}

/**
 * Download data as Markdown file.
 * Each bookmark becomes a Markdown section with metadata.
 */
export function downloadMarkdown(exportObj, filename = 'x-bookmarks.md') {
  const { bookmarks, folders, export_metadata } = exportObj;

  const folderNameMap = new Map();
  for (const f of folders) {
    folderNameMap.set(f.id, f.name);
  }

  let md = `# X.com Bookmarks Export\n\n`;
  md += `- **Exported at:** ${export_metadata.exported_at}\n`;
  md += `- **Total bookmarks:** ${export_metadata.stats.total_bookmarks}\n`;
  md += `- **Total folders:** ${export_metadata.stats.total_folders}\n\n`;
  md += `---\n\n`;

  for (const tweet of bookmarks) {
    const tweetUrl = `https://x.com/${tweet.author?.screen_name || 'i'}/status/${tweet.tweet_id}`;
    const folderNames = (tweet.folders || []).map(fid => folderNameMap.get(fid) || fid);

    md += `## [${tweet.author?.name || 'Unknown'} (@${tweet.author?.screen_name || '?'})](${tweetUrl})\n\n`;
    md += `> ${tweet.full_text.replace(/\n/g, '\n> ')}\n\n`;

    md += `**📊 Metrics:** 👍 ${formatNumber(tweet.metrics?.likes || 0)} · 🔄 ${formatNumber(tweet.metrics?.retweets || 0)} · 💬 ${formatNumber(tweet.metrics?.replies || 0)} · 🔖 ${formatNumber(tweet.metrics?.bookmarks || 0)}`;
    if (tweet.metrics?.views) md += ` · 👁️ ${formatNumber(tweet.metrics.views)}`;
    md += '\n\n';

    if (tweet.created_at) md += `**🕐 Created:** ${tweet.created_at}\n\n`;

    if (folderNames.length > 0) {
      md += `**📁 Folders:** ${folderNames.map(f => `\`${f}\``).join(', ')}\n\n`;
    }

    if (tweet.media && tweet.media.length > 0) {
      const photos = tweet.media.filter(m => m.type === 'photo');
      const videos = tweet.media.filter(m => m.type === 'video' || m.type === 'animated_gif');
      if (photos.length > 0) {
        md += `**🖼️ Media (${photos.length} photos):**\n`;
        for (const p of photos) {
          md += `- ![Photo](${p.url})\n`;
        }
        md += '\n';
      }
      if (videos.length > 0) {
        md += `**🎬 Media (${videos.length} videos):**\n`;
        for (const v of videos) {
          md += `- ${v.type === 'animated_gif' ? 'GIF' : 'Video'}: ${v.url}\n`;
        }
        md += '\n';
      }
    }

    if (tweet.entities?.urls && tweet.entities.urls.length > 0) {
      md += `**🔗 Links:**\n`;
      for (const u of tweet.entities.urls) {
        md += `- [${u.display_url || u.url}](${u.expanded_url || u.url})\n`;
      }
      md += '\n';
    }

    if (tweet.entities?.hashtags && tweet.entities.hashtags.length > 0) {
      md += `**🏷️ Tags:** ${tweet.entities.hashtags.map(h => `#${h}`).join(' ')}\n\n`;
    }

    if (tweet.quoted_tweet) {
      md += `> **💬 Quoting:** @${tweet.quoted_tweet.author?.screen_name || '?'}: ${(tweet.quoted_tweet.full_text || '').substring(0, 200)}${(tweet.quoted_tweet.full_text || '').length > 200 ? '…' : ''}\n\n`;
    }

    md += `[🔗 Open on X.com](${tweetUrl})\n\n`;
    md += `---\n\n`;
  }

  const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
  downloadBlob(blob, filename);
}

/**
 * Download a Blob using chrome.downloads API with fallback to object URL.
 */
function downloadBlob(blob, filename) {
  try {
    // Prefer chrome.downloads API (works in extension context)
    if (chrome.downloads) {
      const url = URL.createObjectURL(blob);
      chrome.downloads.download({
        url,
        filename,
        saveAs: true,
      }, () => {
        // Revoke after a moment
        setTimeout(() => URL.revokeObjectURL(url), 10000);
      });
      return;
    }
  } catch (e) {
    console.warn('[DXB] chrome.downloads failed, using fallback:', e);
  }

  // Fallback: create temporary anchor element
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, 1000);
}

/**
 * Get suggested filename based on export format.
 */
export function getSuggestedFilename(format, stats) {
  const date = new Date().toISOString().split('T')[0];
  const count = stats?.total_bookmarks || 'unknown';
  switch (format) {
    case 'json': return `x-bookmarks-${count}-${date}.json`;
    case 'csv': return `x-bookmarks-${count}-${date}.csv`;
    case 'markdown': return `x-bookmarks-${count}-${date}.md`;
    default: return `x-bookmarks-${date}.json`;
  }
}
