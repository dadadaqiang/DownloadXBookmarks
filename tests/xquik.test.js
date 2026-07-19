import assert from 'node:assert/strict';
import test from 'node:test';

import { normalizeXquikExport, normalizeXquikTweet } from '../lib/xquik.js';

test('normalizes a Xquik tweet into the bookmark export shape', () => {
  const tweet = normalizeXquikTweet({
    id: '123',
    text: 'saved from xquik',
    createdAt: '2026-06-30T00:00:00Z',
    likeCount: 0,
    replyCount: '2',
    author: {
      name: 'Alice',
      username: 'alice',
      verified: true,
    },
    media: [{ type: 'photo', url: 'https://example.com/photo.jpg' }],
    entities: {
      hashtags: [{ text: 'x' }],
      urls: [{ expanded_url: 'https://example.com' }],
    },
  });

  assert.equal(tweet.tweet_id, '123');
  assert.equal(tweet.full_text, 'saved from xquik');
  assert.equal(tweet.author.screen_name, 'alice');
  assert.equal(tweet.metrics.likes, 0);
  assert.equal(tweet.metrics.replies, 2);
  assert.deepEqual(tweet.media, [{ type: 'photo', url: 'https://example.com/photo.jpg' }]);
  assert.deepEqual(tweet.entities.hashtags, ['x']);
});

test('normalizes Xquik search payloads into export objects', () => {
  const exported = normalizeXquikExport({
    tweets: [
      { id: '1', text: 'one', author: { username: 'alice' } },
      { id: '2', text: 'two', author: { username: 'bob' } },
    ],
  });

  assert.equal(exported.export_metadata.tool, 'Xquik');
  assert.equal(exported.export_metadata.stats.total_bookmarks, 2);
  assert.deepEqual(exported.folders, []);
  assert.equal(exported.bookmarks[1].author.screen_name, 'bob');
});

test('preserves author and media from a canonical Xquik lookup payload', () => {
  const exported = normalizeXquikExport({
    tweet: {
      id: '1234567890123456789',
      text: 'lookup result',
      viewCount: '0',
      media: [{ type: 'photo', mediaUrl: 'https://example.com/original.jpg', url: 'https://t.co/short' }],
    },
    author: {
      username: 'xquik',
      profilePicture: 'https://example.com/avatar.jpg',
      followers: 42,
      following: 7,
      isBlueVerified: true,
    },
  });

  const [tweet] = exported.bookmarks;
  assert.equal(tweet.author.screen_name, 'xquik');
  assert.equal(tweet.author.avatar, 'https://example.com/avatar.jpg');
  assert.equal(tweet.author.followers_count, 42);
  assert.equal(tweet.author.friends_count, 7);
  assert.equal(tweet.author.blue_verified, true);
  assert.equal(tweet.metrics.views, 0);
  assert.deepEqual(tweet.media, [{ type: 'photo', url: 'https://example.com/original.jpg' }]);
});
