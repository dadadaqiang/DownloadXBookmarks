// DownloadXBookmarks - Xquik payload adapter

function firstValue(...values) {
  return values.find(value => value !== undefined && value !== null);
}

function asString(value, fallback = '') {
  return typeof value === 'string' ? value : fallback;
}

function asNumber(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const parsed = Number(value.replace(/,/g, ''));
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function normalizeAuthor(raw) {
  const author = raw.author && typeof raw.author === 'object' ? raw.author : {};
  const screenName = asString(
    firstValue(author.username, author.screen_name, raw.username, raw.screen_name),
    'unknown',
  ).replace(/^@/, '');

  return {
    screen_name: screenName,
    name: asString(firstValue(author.name, raw.name), screenName),
    avatar: asString(firstValue(
      author.profilePicture,
      author.profile_image_url,
      author.avatar,
      raw.avatar,
    )),
    description: asString(firstValue(author.description, raw.description)),
    verified: Boolean(firstValue(author.verified, raw.verified)),
    blue_verified: Boolean(firstValue(
      author.isBlueVerified,
      author.blue_verified,
      author.verified,
    )),
    followers_count: asNumber(firstValue(
      author.followers,
      author.followersCount,
      author.followers_count,
      raw.followers_count,
    )),
    friends_count: asNumber(firstValue(
      author.following,
      author.followingCount,
      author.friends_count,
      raw.friends_count,
    )),
  };
}

function normalizeMedia(raw) {
  const media = firstValue(raw.media, raw.attachments?.media, []);
  if (!Array.isArray(media)) return [];

  return media
    .map(item => {
      if (!item || typeof item !== 'object') return null;
      const url = asString(firstValue(
        item.mediaUrl,
        item.media_url_https,
        item.preview_image_url,
        item.url,
      ));
      if (!url) return null;
      return {
        type: asString(item.type, 'photo'),
        url,
      };
    })
    .filter(Boolean);
}

function normalizeEntities(raw) {
  const entities = raw.entities && typeof raw.entities === 'object' ? raw.entities : {};
  return {
    urls: Array.isArray(entities.urls)
      ? entities.urls.map(item => ({
        url: asString(firstValue(item.url, item.expanded_url)),
        expanded_url: asString(firstValue(item.expanded_url, item.url)),
        display_url: asString(firstValue(item.display_url, item.expanded_url, item.url)),
        title: null,
      }))
      : [],
    hashtags: Array.isArray(entities.hashtags)
      ? entities.hashtags.map(item => asString(firstValue(item.text, item))).filter(Boolean)
      : [],
    mentions: Array.isArray(entities.mentions || entities.user_mentions)
      ? (entities.mentions || entities.user_mentions).map(item => ({
        screen_name: asString(firstValue(item.screen_name, item.username)),
        name: asString(item.name),
        id: asString(firstValue(item.id, item.id_str)),
      }))
      : [],
  };
}

function xquikTweetList(payload) {
  if (!payload || typeof payload !== 'object') return [];
  for (const key of ['tweets', 'results', 'data']) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  if (payload.tweet && typeof payload.tweet === 'object') {
    const author = payload.tweet.author || payload.author;
    return [{ ...payload.tweet, ...(author ? { author } : {}) }];
  }
  return [payload];
}

export function normalizeXquikTweet(raw, folders = []) {
  const author = normalizeAuthor(raw);
  const rawViews = firstValue(raw.viewCount, raw.view_count, raw.views);
  return {
    tweet_id: asString(firstValue(raw.id, raw.tweet_id, raw.rest_id)),
    full_text: asString(firstValue(raw.text, raw.full_text, raw.content)),
    created_at: asString(firstValue(raw.created_at, raw.createdAt)),
    author,
    metrics: {
      likes: asNumber(firstValue(raw.likeCount, raw.like_count, raw.likes)),
      retweets: asNumber(firstValue(raw.retweetCount, raw.retweet_count, raw.retweets)),
      replies: asNumber(firstValue(raw.replyCount, raw.reply_count, raw.replies)),
      bookmarks: asNumber(firstValue(raw.bookmarkCount, raw.bookmark_count, raw.bookmarks)),
      views: rawViews === undefined || rawViews === null ? null : asNumber(rawViews),
    },
    media: normalizeMedia(raw),
    entities: normalizeEntities(raw),
    folders,
    quoted_tweet: null,
    card: null,
    lang: asString(raw.lang),
    source: 'xquik',
    is_quote_status: false,
    retweeted_status_id: null,
    in_reply_to_user_id: asString(firstValue(raw.in_reply_to_user_id, raw.in_reply_to_user_id_str)),
    possibly_sensitive: Boolean(raw.possibly_sensitive),
  };
}

export function normalizeXquikExport(payload) {
  const bookmarks = xquikTweetList(payload)
    .filter(item => item && typeof item === 'object')
    .map(item => normalizeXquikTweet(item));

  return {
    export_metadata: {
      tool: 'Xquik',
      exported_at: new Date().toISOString(),
      stats: {
        total_bookmarks: bookmarks.length,
        total_folders: 0,
        bookmarks_in_folders: 0,
      },
    },
    folders: [],
    bookmarks,
  };
}
