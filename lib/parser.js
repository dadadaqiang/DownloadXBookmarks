// DownloadXBookmarks - API Response Parser
// Extracts tweet data and cursors from x.com GraphQL responses

/**
 * Parse a Bookmarks page response into tweets array + cursor
 * Supports both bookmark_timeline_v2 and bookmark_timeline response shapes.
 */
export function parseBookmarksPage(data) {
  // Navigate the nested response structure
  const timeline = data?.data?.bookmark_timeline_v2?.timeline
    || data?.data?.bookmark_timeline?.timeline
    || data?.data?.viewer?.bookmark_timeline_v2?.timeline
    || {};

  const instructions = timeline.instructions || [];
  let entries = [];
  let bottomCursor = null;

  for (const instr of instructions) {
    if (instr.type === 'TimelineAddEntries' && instr.entries) {
      entries = instr.entries;
    }
    if (instr.type === 'TimelinePinEntry' && instr.entry) {
      entries = [instr.entry, ...entries];
    }
  }

  // Extract cursor from entries
  for (const entry of entries) {
    if (entry.content?.cursorType === 'Bottom' || entry.content?.cursorType === 'BottomCursor') {
      bottomCursor = entry.content.value || entry.entryId;
    }
  }

  // Filter out cursor entries, keep only tweet entries
  const tweetEntries = entries.filter(e => {
    const ct = e.content?.cursorType;
    return !ct && e.entryId && (e.entryId.startsWith('tweet-') || e.entryId.startsWith('notetweet-') || e.entryId.startsWith('homeConversation-'));
  });

  const tweets = [];
  for (const entry of tweetEntries) {
    const tweet = extractTweet(entry);
    if (tweet) tweets.push(tweet);
  }

  return { tweets, bottomCursor };
}

/**
 * Extract a single tweet object from a timeline entry.
 * Handles TweetWithVisibilityResults, TweetTombstone, and null/Unavailable cases.
 */
function extractTweet(entry) {
  try {
    const content = entry.content || entry;
    const itemContent = content?.content?.itemContent
      || content?.itemContent
      || content;

    // Handle tombstone (deleted/suspended tweets)
    if (itemContent?.__typename === 'TweetTombstone' || itemContent?.tombstone) {
      return null;
    }

    // Handle unavailable tweets
    if (itemContent?.__typename === 'TweetUnavailable') {
      return null;
    }

    // Main tweet result (with visibility results wrapper in newer API)
    let tweetResult = null;

    // Path 1: tweetResult with visibility_results
    if (itemContent?.tweet_results?.result) {
      tweetResult = itemContent.tweet_results.result;
    }
    // Path 2: direct result with legacy
    else if (itemContent?.legacy) {
      tweetResult = itemContent;
    }
    // Path 3: result directly on itemContent
    else if (itemContent?.result?.legacy) {
      tweetResult = itemContent.result;
    }
    // Path 4: __typename check
    else if (itemContent?.__typename === 'Tweet') {
      tweetResult = itemContent;
    }

    if (!tweetResult) return null;

    // Handle TweetWithVisibilityResults wrapper
    const result = tweetResult?.tweet || tweetResult;

    // Extract the tweet
    return normalizeTweet(result || tweetResult);

  } catch (e) {
    console.warn('[DXB] Failed to extract tweet from entry:', e.message);
    return null;
  }
}

/**
 * Normalize a raw tweet result into our standard format.
 */
function normalizeTweet(result) {
  if (!result) return null;

  const core = result.core || {};
  const user = core.user_results?.result || {};

  const legacy = result.legacy || {};
  const noteTweet = result.note_tweet?.note_tweet_results?.result;

  // Full text: prefer note_tweet for >280 char tweets
  const fullText = noteTweet?.text || legacy.full_text || '';

  // Media
  const media = extractMedia(legacy, result);

  // Quoted tweet
  const quotedTweet = extractQuotedTweet(legacy, result);

  // Card (link preview)
  const card = extractCard(result.card?.legacy);

  // Metrics
  const rawViewCount = result.views?.count;
  const parsedViewCount = Number.parseInt(String(rawViewCount), 10);
  const metrics = {
    likes: legacy.favorite_count ?? 0,
    retweets: legacy.retweet_count ?? 0,
    replies: legacy.reply_count ?? 0,
    bookmarks: legacy.bookmark_count ?? 0,
    views: rawViewCount === undefined || rawViewCount === null || !Number.isFinite(parsedViewCount)
      ? null
      : parsedViewCount,
  };

  // Entities
  const entities = legacy.entities || {};
  const extendedEntities = legacy.extended_entities || {};

  return {
    tweet_id: legacy.id_str || result.rest_id || '',
    full_text: fullText,
    created_at: legacy.created_at || '',
    author: {
      screen_name: user.legacy?.screen_name || '',
      name: user.legacy?.name || '',
      avatar: user.legacy?.profile_image_url_https || '',
      description: user.legacy?.description || '',
      verified: !!user.legacy?.verified,
      blue_verified: !!user.legacy?.verified_type,
      followers_count: user.legacy?.followers_count ?? 0,
      friends_count: user.legacy?.friends_count ?? 0,
    },
    metrics,
    media,
    entities: {
      urls: (entities.urls || []).map(u => ({
        url: u.url,
        expanded_url: u.expanded_url,
        display_url: u.display_url,
        title: null, // enriched later from card
      })),
      hashtags: (entities.hashtags || []).map(h => h.text),
      mentions: (entities.user_mentions || []).map(m => ({
        screen_name: m.screen_name,
        name: m.name,
        id: m.id_str,
      })),
    },
    quoted_tweet: quotedTweet,
    card: card,
    lang: legacy.lang || '',
    source: legacy.source || '',
    is_quote_status: !!legacy.is_quote_status,
    retweeted_status_id: legacy.retweeted_status_result?.result?.legacy?.id_str || null,
    in_reply_to_user_id: legacy.in_reply_to_user_id_str || null,
    possibly_sensitive: !!legacy.possibly_sensitive,
  };
}

/**
 * Extract media items from a tweet.
 */
function extractMedia(legacy, result) {
  const mediaItems = [];

  // Check extended_entities first (more complete)
  const extendedMedia = legacy.extended_entities?.media || legacy.entities?.media || [];
  for (const m of extendedMedia) {
    if (m.type === 'photo') {
      mediaItems.push({
        type: 'photo',
        url: m.media_url_https + '?format=jpg&name=orig',
        original_url: m.media_url_https,
        width: m.original_info?.width || 0,
        height: m.original_info?.height || 0,
        alt_text: m.ext_alt_text || null,
      });
    } else if (m.type === 'video') {
      const variants = m.video_info?.variants || [];
      // Pick the highest bitrate MP4
      const best = variants
        .filter(v => v.content_type === 'video/mp4')
        .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0))[0];
      mediaItems.push({
        type: 'video',
        url: best?.url || m.media_url_https,
        poster: m.media_url_https,
        width: m.original_info?.width || 0,
        height: m.original_info?.height || 0,
        duration_millis: m.video_info?.duration_millis || null,
        bitrate: best?.bitrate || null,
      });
    } else if (m.type === 'animated_gif') {
      const variants = m.video_info?.variants || [];
      const gifVariant = variants.find(v => v.content_type === 'video/mp4');
      mediaItems.push({
        type: 'animated_gif',
        url: gifVariant?.url || m.media_url_https,
        poster: m.media_url_https,
        width: m.original_info?.width || 0,
        height: m.original_info?.height || 0,
      });
    }
  }

  return mediaItems;
}

/**
 * Extract quoted tweet (recursive).
 */
function extractQuotedTweet(legacy, result) {
  try {
    const quotedResult = legacy.quoted_status_permalink?.result
      || result.quoted_status_result?.result
      || legacy.quoted_status_result?.result
      || null;

    // Or the inline quoted_status object
    const quotedStatus = legacy.quoted_status;
    if (quotedStatus && quotedStatus.id_str) {
      return normalizeTweet({ legacy: quotedStatus, rest_id: quotedStatus.id_str });
    }

    if (!quotedResult) return null;

    // Recursively normalize the quoted tweet (one level only to avoid cycles)
    const normalized = normalizeTweet(quotedResult);
    return normalized;
  } catch {
    return null;
  }
}

/**
 * Extract card info (link preview).
 */
function extractCard(cardLegacy) {
  if (!cardLegacy) return null;
  return {
    title: cardLegacy.title || null,
    description: cardLegacy.description || null,
    url: cardLegacy.url || null,
    domain: cardLegacy.domain || null,
    image: cardLegacy.thumbnail_image?.url || cardLegacy.image?.url || null,
    player_url: cardLegacy.player_url || null,
  };
}

/**
 * Parse folder list from BookmarkFoldersSlice response.
 */
export function parseFolderList(data) {
  try {
    const slice = data?.data?.bookmark_folder_slice || data?.data?.viewer?.bookmark_folder_slice || {};
    const folders = slice.folders || [];

    return folders.map(f => ({
      id: f.id || f.folder_id || '',
      name: f.name || f.folder_name || 'Untitled',
      bookmark_count: f.bookmark_count ?? 0,
      sort_order: f.sort_order ?? 0,
    }));
  } catch (e) {
    console.warn('[DXB] Failed to parse folder list:', e.message);
    return [];
  }
}

/**
 * Parse folder timeline (bookmarks within a folder).
 */
export function parseFolderTimeline(data) {
  try {
    const timeline = data?.data?.bookmark_folder_timeline?.timeline
      || data?.data?.viewer?.bookmark_folder_timeline?.timeline
      || {};

    const instructions = timeline.instructions || [];
    let entries = [];
    let bottomCursor = null;

    for (const instr of instructions) {
      if (instr.type === 'TimelineAddEntries' && instr.entries) {
        entries = instr.entries;
      }
    }

    for (const entry of entries) {
      if (entry.content?.cursorType === 'Bottom' || entry.content?.cursorType === 'BottomCursor') {
        bottomCursor = entry.content.value || entry.entryId;
      }
    }

    const tweetEntries = entries.filter(e => {
      const ct = e.content?.cursorType;
      return !ct && e.entryId && (e.entryId.startsWith('tweet-') || e.entryId.startsWith('notetweet-'));
    });

    const tweets = [];
    for (const entry of tweetEntries) {
      const tweet = extractTweet(entry);
      if (tweet) tweets.push(tweet);
    }

    return { tweets, bottomCursor };
  } catch (e) {
    console.warn('[DXB] Failed to parse folder timeline:', e.message);
    return { tweets: [], bottomCursor: null };
  }
}
