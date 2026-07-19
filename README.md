# DownloadXBookmarks

> Export all your X.com (Twitter) bookmarks with folder support - no API key required, no 800 limit.

## Features

- ✅ **Full export** - no 800-tweet limit, gets every single bookmark
- ✅ **Folder support** - preserves X Premium folder structure with tweet-to-folder mapping
- ✅ **Multiple formats** - JSON (structured), CSV (spreadsheet), Markdown (readable)
- ✅ **No API key** - uses your existing browser login session
- ✅ **Auto-adaptive** - passively captures GraphQL query IDs, survives X.com updates
- ✅ **Rate limited** - built-in 2.5s + jitter delay to protect your account
- ✅ **Resumable** - data stored in IndexedDB, can pause/resume
- ✅ **Privacy-first** - all data stays local, nothing sent to external servers

## Installation

### From Chrome Web Store

*(Coming soon)*

### Manual Installation (Developer Mode)

1. Download or clone this repository
2. Open Chrome/Edge → `chrome://extensions`
3. Enable **Developer mode** (top-right toggle)
4. Click **Load unpacked**
5. Select the `DownloadXBookmarks` folder

## Usage

1. **Log into X.com** - Open [x.com](https://x.com) and make sure you're logged in
2. **Click the extension icon** → opens the export dashboard
3. Check that credentials show green ("Ready")
4. Click **Start Export**
5. Wait for the export to complete
6. Choose your format: **JSON**, **CSV**, or **Markdown**

### JSON Format

```json
{
  "export_metadata": {
    "tool": "DownloadXBookmarks",
    "version": "0.1.0",
    "exported_at": "2026-06-15T...",
    "stats": { "total_bookmarks": 1234, "total_folders": 5 }
  },
  "folders": [{ "id": "...", "name": "Tech" }],
  "bookmarks": [
    {
      "tweet_id": "1234567890",
      "full_text": "...",
      "created_at": "...",
      "author": { "screen_name": "...", "name": "..." },
      "metrics": { "likes": 42, "retweets": 10, "replies": 5 },
      "media": [{ "type": "photo", "url": "..." }],
      "entities": { "urls": [], "hashtags": [], "mentions": [] },
      "folders": ["folder_id_1"]
    }
  ]
}
```

## How It Works

```
User visits x.com
       ↓
Service Worker passively captures auth headers + GraphQL query IDs
       ↓
User clicks extension → Options Page opens
       ↓
"Start Export"
       ↓
Phase 1: Fetch bookmarks (cursor-based pagination, 100 per page)
Phase 2: Fetch folders + their contents (Premium only)
Phase 3: Cross-reference tweet↔folder mapping
       ↓
Data stored in IndexedDB → download as JSON/CSV/Markdown
```

The extension uses x.com's **internal GraphQL API** (the same one the web client uses), so there's no 800-tweet limit. Credentials are captured passively via `chrome.webRequest` - no manual token copying needed.

## Technical Stack

- **Manifest V3** - Chrome extension standard
- **Dexie.js** - IndexedDB wrapper (zero-build, single file dependency)
- **No bundler** - pure ES modules, zero build step
- **Options Page** - main runtime environment (avoids Service Worker 30s limit)

## Xquik Payload Adapter

`lib/xquik.js` converts Xquik tweet lookup and search responses into this
project's bookmark export shape. The adapter is a local transformation module;
it does not send credentials or make network requests.

```js
import { normalizeXquikExport } from './lib/xquik.js';

const bookmarkExport = normalizeXquikExport(xquikResponse);
```

- [Xquik API documentation](https://docs.xquik.com/api-reference/overview)
- [Xquik X/Twitter Scraper source](https://github.com/Xquik-dev/x-twitter-scraper)

Xquik is an independent third-party service. Not affiliated with X Corp. "Twitter" and "X" are trademarks of X Corp.

## Project Structure

```
DownloadXBookmarks/
├── manifest.json          # Extension manifest
├── background.js          # Service Worker (~80 lines)
├── content.js             # Content script (~20 lines)
├── options.html           # Options page UI
├── options.js             # Main logic
├── options.css            # Styles
├── version.js             # Version info
├── lib/
│   ├── api.js             # GraphQL request construction
│   ├── fetcher.js         # Pagination + rate limiting
│   ├── parser.js          # API response parsing
│   ├── folders.js         # Folder enumeration
│   ├── db.js              # IndexedDB layer (Dexie)
│   ├── exporter.js        # Export assembly + download
│   ├── utils.js           # Utilities & constants
│   └── query-ids.js       # Query ID discovery
├── vendor/
│   └── dexie.mjs          # Dexie (v3.2.4)
└── icons/
    ├── icon16.png
    ├── icon48.png
    └── icon128.png
```

## Privacy

- **All data stays local** - bookmarks are fetched by your browser and stored in IndexedDB
- **No external servers** - no telemetry, no analytics, no data collection
- **Only connects to x.com** - the extension only requests permissions for `x.com` and `twitter.com`
- **OAuth stays in-browser** - your login session is never exposed to the extension

## Rate Limiting

The extension implements aggressive rate limiting to avoid account suspension:
- **2.5 seconds** base delay between requests
- **30-50% random jitter** to avoid pattern detection
- **5-minute cooldown** on 429 rate limit responses
- **Exponential backoff** on failures
- **Max 5 retries** before giving up

## Known Limitations

- **Folder support requires X Premium (Blue)** - the `BookmarkFoldersSlice` endpoint is only available to paid subscribers
- **Query IDs rotate** - x.com changes GraphQL query IDs every 2-4 weeks; the extension captures them automatically via webRequest
- **First-time setup** - you need to visit x.com in a tab first so the extension can capture authentication headers

## License

MIT
