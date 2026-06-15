// DownloadXBookmarks — Service Worker
// Minimal SW: passively captures auth headers + queryId from x.com GraphQL requests
// Opens options page on icon click

const STORAGE_PREFIX = 'dxb_';
const RULE_ID = 1;

// ---- declarativeNetRequest: inject Origin + Referer for extension-initiated requests ----
chrome.runtime.onInstalled.addListener(async () => {
  try {
    const existingRules = await chrome.declarativeNetRequest.getDynamicRules();
    const existingIds = existingRules.map(r => r.id);
    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: existingIds,
      addRules: [{
        id: RULE_ID,
        priority: 1,
        action: {
          type: 'modifyHeaders',
          requestHeaders: [
            { header: 'Origin', operation: 'set', value: 'https://x.com' },
            { header: 'Referer', operation: 'set', value: 'https://x.com/' }
          ]
        },
        condition: {
          urlFilter: 'https://x.com/i/api/graphql/',
          initiatorDomains: [chrome.runtime.id],
          resourceTypes: ['xmlhttprequest']
        }
      }]
    });
  } catch (e) {
    console.warn('Failed to set declarativeNetRequest rules:', e);
  }
});

// ---- passive credential capture via webRequest ----
chrome.webRequest.onSendHeaders.addListener(
  (details) => {
    // Only capture from the main x.com page context (not extension)
    if (details.initiator && details.initiator === `chrome-extension://${chrome.runtime.id}`) return;

    const url = details.url;
    if (!url.includes('/i/api/graphql/')) return;

    const headers = {};
    for (const h of (details.requestHeaders || [])) {
      headers[h.name.toLowerCase()] = h.value;
    }

    const auth = headers['authorization'];
    const ct0 = headers['x-csrf-token'];
    const clientUUID = headers['x-client-uuid'];
    const clientTxnId = headers['x-client-transaction-id'];

    if (!auth && !ct0) return;

    // Extract queryId from URL: /graphql/(QUERY_ID)/(OperationName)
    const graphqlMatch = url.match(/\/graphql\/([^/]+)\/([^/?]+)/);
    const queryId = graphqlMatch ? graphqlMatch[1] : null;
    const operationName = graphqlMatch ? graphqlMatch[2] : null;

    // Extract features from query string
    let features = null;
    const qsMatch = url.match(/[?&]features=([^&]+)/);
    if (qsMatch) {
      try {
        features = JSON.parse(decodeURIComponent(qsMatch[1]));
      } catch { /* ignore */ }
    }

    // Build credential object
    const creds = {};
    if (auth) creds.authorization = auth;
    if (ct0) creds['x-csrf-token'] = ct0;
    if (clientUUID) creds['x-client-uuid'] = clientUUID;
    if (clientTxnId) creds['x-client-transaction-id'] = clientTxnId;

    const storageKey = STORAGE_PREFIX + 'creds';

    // Store credentials
    chrome.storage.local.get(storageKey, (result) => {
      const existing = result[storageKey] || {};
      const merged = { ...existing, ...creds };
      // Always update ct0 if present
      if (ct0) merged['x-csrf-token'] = ct0;
      // Update clientUUID if we don't have one
      if (clientUUID && !existing['x-client-uuid']) merged['x-client-uuid'] = clientUUID;

      chrome.storage.local.set({ [storageKey]: merged });

      // Store queryId if this is a bookmark-related operation
      if (queryId && operationName) {
        const qidKey = STORAGE_PREFIX + 'queryIds';
        chrome.storage.local.get(qidKey, (res) => {
          const qids = res[qidKey] || {};
          if (!qids[operationName]) {
            qids[operationName] = { queryId, capturedAt: Date.now(), operationName };
            chrome.storage.local.set({ [qidKey]: qids });
          }
        });
      }

      // Store features if present
      if (features) {
        const featKey = STORAGE_PREFIX + 'features';
        chrome.storage.local.set({ [featKey]: features });
      }
    });
  },
  { urls: ['https://x.com/i/api/graphql/*', 'https://twitter.com/i/api/graphql/*'] },
  ['requestHeaders']
);

// ---- icon click → open options page ----
chrome.action.onClicked.addListener(() => {
  chrome.runtime.openOptionsPage();
});

// ---- handle messages from options page ----
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'GET_CREDS') {
    chrome.storage.local.get([STORAGE_PREFIX + 'creds', STORAGE_PREFIX + 'queryIds', STORAGE_PREFIX + 'features'], (res) => {
      sendResponse({
        creds: res[STORAGE_PREFIX + 'creds'] || null,
        queryIds: res[STORAGE_PREFIX + 'queryIds'] || {},
        features: res[STORAGE_PREFIX + 'features'] || null
      });
    });
    return true;
  }

  if (msg.type === 'GET_USER_ID') {
    chrome.storage.local.get(STORAGE_PREFIX + 'userId', (res) => {
      sendResponse({ userId: res[STORAGE_PREFIX + 'userId'] || null });
    });
    return true;
  }

  if (msg.type === 'CLEAR_DATA') {
    chrome.storage.local.remove([
      STORAGE_PREFIX + 'creds',
      STORAGE_PREFIX + 'queryIds',
      STORAGE_PREFIX + 'features',
      STORAGE_PREFIX + 'userId'
    ], () => sendResponse({ ok: true }));
    return true;
  }
});
