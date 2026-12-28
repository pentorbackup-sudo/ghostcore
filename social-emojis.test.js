const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { groups, reactions } = require("./app/social-emojis");

test("all reactions are available in the picker", () => {
  const options = new Set(groups.flatMap(group => group.items.map(([emoji]) => emoji)));
  assert.equal(new Set(reactions).size, reactions.length);
  for (const emoji of reactions) assert.ok(options.has(emoji), emoji);
});

test("the reaction migration matches the desktop picker", () => {
  const sql = fs.readFileSync(path.join(__dirname, "supabase/migrations/202612270007_more_chat_reactions.sql"), "utf8");
  const lists = Array.from(sql.matchAll(/(?:check \(emoji in|p_emoji not in) \(([\s\S]*?)\)/g));
  assert.equal(lists.length, 2);
  for (const [, list] of lists) {
    const values = Array.from(list.matchAll(/'([^']+)'/g), match => match[1]);
    assert.deepEqual(values, reactions);
  }
});
