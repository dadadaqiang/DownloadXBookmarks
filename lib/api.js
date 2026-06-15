// DownloadXBookmarks — GraphQL API layer
// Constructs and sends authenticated requests to x.com's internal GraphQL API

const STORAGE_PREFIX = 'dxb_';

// Public bearer token used by x.com web client
const BEARER_TOKEN = 'AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA';

// Default feature flags (as observed from x.com web client)
// These may need periodic updates as X.com adds/removes flags
export const DEFAULT_FEATURES = {
  centralized_qpt_pledge_desktop_interstitial_phase_2: false,
  responsive_web_edit_tweet_api_enabled: false,
  responsive_web_enhance_cards_enabled: false,
  responsive_web_exclude_secondary_text_color: false,
  responsive_web_media_download_video_enabled: false,
  responsive_web_twitter_blue_verified_badge_is_enabled: true,
  responsive_web_graphql_exclude_directive_enabled: true,
  verified_phone_label_enabled: false,
  responsive_web_graphql_skip_user_profile_image_extensions_enabled: false,
  responsive_web_graphql_timeline_navigation_enabled: true,
  tweet_with_visibility_results_prefer_gql_limited_actions_policy_enabled: true,
  responsive_web_media_upload_metrics_enabled: false,
  responsive_web_media_downloadable_enabled: false,
  longform_notetweets_consumption_enabled: true,
  longform_notetweets_inline_media_enabled: true,
  tweetypie_unmention_optimization_enabled: true,
  responsive_web_twitter_article_tweet_consumption_enabled: false,
  tweet_awards_web_tipping_enabled: false,
  creator_subscriptions_quote_tweet_preview_enabled: false,
  freedom_of_speech_not_reach_fetch_enabled: true,
  standardized_nudges_misinfo: true,
  tweet_with_visibility_results_prefer_gql_limited_actions_policy_enabled: true,
  responsive_web_twitter_article_tweet_consumption_enabled: false,
  rweb_lists_timeline_redesign_enabled: true,
  responsive_web_home_pin_tweet_enabled: false,
  responsive_web_tweet_with_visibility_results_require_g_od_less_blu_enabled: false,
  responsive_web_media_download_button_enabled: false,
  responsive_web_birdwatch_tweet_notes_enabled: false,
  responsive_web_paper_media_download_enabled: false,
};

/**
 * Get fresh ct0 cookie from chrome.cookies API
 */
export async function getFreshCt0() {
  try {
    const cookie = await chrome.cookies.get({
      url: 'https://x.com',
      name: 'ct0'
    });
    return cookie ? cookie.value : null;
  } catch {
    return null;
  }
}

/**
 * Read stored credentials from chrome.storage.local
 */
export async function getCredentials() {
  return new Promise((resolve) => {
    chrome.storage.local.get([STORAGE_PREFIX + 'creds'], (res) => {
      resolve(res[STORAGE_PREFIX + 'creds'] || null);
    });
  });
}

/**
 * Read stored queryIds from chrome.storage.local
 */
export async function getStoredQueryIds() {
  return new Promise((resolve) => {
    chrome.storage.local.get([STORAGE_PREFIX + 'queryIds'], (res) => {
      resolve(res[STORAGE_PREFIX + 'queryIds'] || {});
    });
  });
}

/**
 * Read stored features from chrome.storage.local
 */
export async function getStoredFeatures() {
  return new Promise((resolve) => {
    chrome.storage.local.get([STORAGE_PREFIX + 'features'], (res) => {
      resolve(res[STORAGE_PREFIX + 'features'] || null);
    });
  });
}

/**
 * Build the GraphQL URL with queryId, operationName, variables, and features
 */
export function buildGraphQLUrl(queryId, operationName, variables, features) {
  const base = 'https://x.com/i/api/graphql/' + queryId + '/' + operationName;
  const params = new URLSearchParams();
  params.set('variables', JSON.stringify(variables));
  params.set('features', JSON.stringify(features || DEFAULT_FEATURES));
  return base + '?' + params.toString();
}

/**
 * Execute a GraphQL request to x.com's internal API
 * @param {string} queryId - The GraphQL query ID
 * @param {string} opName - Operation name (e.g., 'Bookmarks', 'BookmarkFoldersSlice')
 * @param {object} variables - GraphQL variables object
 * @param {object} creds - Credentials object with authorization, x-csrf-token etc.
 * @param {object} [features] - Optional feature flags override
 * @returns {Promise<object>} Parsed JSON response
 */
export async function graphqlRequest(queryId, opName, variables, creds, features) {
  const url = buildGraphQLUrl(queryId, opName, variables, features || DEFAULT_FEATURES);

  // Always get a fresh ct0 before each request (cookie rotates)
  const ct0 = await getFreshCt0();

  const headers = {
    'authorization': creds?.authorization || BEARER_TOKEN,
    'x-csrf-token': ct0 || creds?.['x-csrf-token'] || '',
    'content-type': 'application/json',
    'x-twitter-active-user': 'yes',
    'x-twitter-auth-type': 'OAuth2Session',
    'x-client-uuid': creds?.['x-client-uuid'] || '',
  };

  if (creds?.['x-client-transaction-id']) {
    headers['x-client-transaction-id'] = creds['x-client-transaction-id'];
  }

  const response = await fetch(url, {
    method: 'GET',
    headers,
    credentials: 'include',
  });

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    const err = new Error(`GraphQL ${opName} failed: ${response.status} ${response.statusText}`);
    err.status = response.status;
    err.body = text;
    throw err;
  }

  return response.json();
}
