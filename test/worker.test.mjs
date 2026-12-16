import assert from "node:assert/strict";
import test from "node:test";
import { parseRss } from "../worker/src/index.js";

test("CNBC-style RSS items keep the title and an https link", () => {
  const xml = `<?xml version="1.0"?><rss><channel>
    <item><title><![CDATA[Futures slip &amp; yields rise]]></title><link>https://www.cnbc.com/a.html</link><pubDate>Wed, 16 Dec 2026 01:27 GMT</pubDate></item>
    <item><title>Second</title><link>http://insecure.example/nope</link></item>
    <item><title>Third</title><link>https://www.cnbc.com/b.html</link><pubDate>Wed, 16 Dec 2026 02:00 GMT</pubDate></item>
  </channel></rss>`;
  const items = parseRss(xml);
  assert.equal(items.length, 2);
  assert.equal(items[0].title, "Futures slip & yields rise");
  assert.equal(items[0].link, "https://www.cnbc.com/a.html");
  assert.equal(items[1].title, "Third");
});
