const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { groups, reactions } = require("./app/social-emojis");

test("Unicode catalog includes complete sequences, flags and skin tones", () => {
  assert.equal(reactions.length, 3953);
  assert.equal(new Set(reactions).size, reactions.length);
  assert.equal(groups.length, 10);
  for (const emoji of ["👩🏽‍💻", "🧑🏿‍🚀", "🇩🇪", "👨‍👩‍👧‍👦", "❤️‍🔥", "🫠", "👍"]) {
    assert.ok(reactions.includes(emoji), emoji);
  }
});

test("database migration accepts exactly the desktop catalog", () => {
  const sql = fs.readFileSync(path.join(__dirname, "supabase/migrations/202612270010_unicode_emoji_reactions.sql"), "utf8");
  const array = sql.match(/select coalesce\(p_emoji = any \(array\[([\s\S]*?)\]::text\[\]\), false\)/)?.[1];
  assert.ok(array);
  const values = Array.from(array.matchAll(/'([^']+)'/g), match => match[1]);
  assert.deepEqual(values, reactions);
  assert.match(sql, /check \(public\.ghostcore_is_supported_emoji\(emoji\)\)/);
  assert.match(sql, /if not public\.ghostcore_is_supported_emoji\(p_emoji\) then/);
});

test("previously supported reactions remain available", () => {
  const sql = fs.readFileSync(path.join(__dirname, "supabase/migrations/202612270009_chat_media_reactions.sql"), "utf8");
  const list = sql.match(/check \(emoji in \(([\s\S]*?)\)\)/)?.[1];
  assert.ok(list);
  for (const [, emoji] of list.matchAll(/'([^']+)'/g)) assert.ok(reactions.includes(emoji), emoji);
});
