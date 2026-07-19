import assert from 'node:assert/strict';
import test from 'node:test';

import { parseBookmarksPage } from '../lib/parser.js';

test('preserves a numeric zero view count', () => {
  const page = parseBookmarksPage({
    data: {
      bookmark_timeline_v2: {
        timeline: {
          instructions: [{
            type: 'TimelineAddEntries',
            entries: [{
              entryId: 'tweet-123',
              content: {
                itemContent: {
                  tweet_results: {
                    result: {
                      rest_id: '123',
                      legacy: { id_str: '123', full_text: 'zero views' },
                      views: { count: 0 },
                    },
                  },
                },
              },
            }],
          }],
        },
      },
    },
  });

  assert.equal(page.tweets.length, 1);
  assert.equal(page.tweets[0].metrics.views, 0);
});
