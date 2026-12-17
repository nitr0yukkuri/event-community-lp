import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  siteConfig,
  robotsText,
  sitemapXml,
  websiteSchema,
  SITE_NAME,
  discordInviteCode,
  discordInviteUrl,
} from '../shared/site/seo.mjs';

test('the public invitation defaults to the community link and can be overridden or disabled', () => {
  assert.equal(discordInviteUrl(discordInviteCode(undefined)), 'https://discord.gg/ZUzsuH3cuA');
  assert.equal(
    discordInviteUrl(discordInviteCode('another-invite')),
    'https://discord.gg/another-invite',
  );
  for (const value of ['', 'invalid/code'])
    assert.equal(discordInviteUrl(discordInviteCode(value)), null);
});
test('indexing requires explicit production configuration and invite', () => {
  for (const args of [
    [undefined, 'true', 'invite'],
    ['http://community.example.net', 'true', 'invite'],
    ['https://community.example.net/path', 'true', 'invite'],
    ['https://community.example.net/', 'false', 'invite'],
    ['https://community.example.net/', 'true', ''],
    ['https://community.example.net/', 'true', 'bad/code'],
  ])
    assert.equal(siteConfig(...args).indexable, false);
});
test('canonical and sitemap use normalized HTTPS origin', () => {
  const c = siteConfig('https://community.example.net', 'true', 'invite');
  assert.equal(c.indexable, true);
  assert.equal(c.url, 'https://community.example.net/');
  assert.match(robotsText(c), /Sitemap: https:\/\/community\.example\.net\/sitemap\.xml/);
  assert.match(sitemapXml(c), /<loc>https:\/\/community\.example\.net\/<\/loc>/);
  assert.equal(websiteSchema(c.url).name, SITE_NAME);
});
test('unconfigured builds have no sitemap URLs and remain crawlable for noindex', () => {
  const c = siteConfig();
  assert.match(robotsText(c), /Allow: \//);
  assert.doesNotMatch(robotsText(c), /Sitemap:/);
  assert.doesNotMatch(sitemapXml(c), /<loc>/);
});
