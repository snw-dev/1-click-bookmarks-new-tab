const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");

const root = join(__dirname, "..");
const context = vm.createContext({
  CANCEL_URL: "chrome-extension://test-extension/cancel.html",
  URL,
  console: { log() {}, warn() {} },
});
for (const file of ["js/worker/config.js", "js/worker/urls.js"]) {
  vm.runInContext(readFileSync(join(root, file), "utf8"), context, { filename: file });
}
const api = (name) => vm.runInContext(name, context);

test("marker is a query parameter; no @username is ever added", () => {
  assert.equal(api("addMarker")("https://example.com/"), "https://example.com/?__bm_newtab=1");
  assert.equal(api("addMarker")("https://user:pass@example.com/path"),
    "https://user:pass@example.com/path?__bm_newtab=1");
  assert.equal(api("hasMarker")("https://newtab@example.com/"), false,
    "the old @ marker is not recognized and must not be left in URLs");
  assert.doesNotMatch(api("addMarker")("https://example.com/"), /newtab@/i);
});

test("marker placement preserves existing queries, fragments, and empty queries", () => {
  const cases = [
    ["https://example.com/page", "https://example.com/page?__bm_newtab=1"],
    ["https://example.com/page?a=1", "https://example.com/page?a=1&__bm_newtab=1"],
    ["https://example.com/page#section", "https://example.com/page?__bm_newtab=1#section"],
    ["https://example.com/page?a=1&b=two#section",
      "https://example.com/page?a=1&b=two&__bm_newtab=1#section"],
    ["https://example.com/page?", "https://example.com/page?&__bm_newtab=1"],
    ["https://example.com/page?#", "https://example.com/page?&__bm_newtab=1#"],
    ["http://192.168.1.50:8080/", "http://192.168.1.50:8080/?__bm_newtab=1"],
    ["https://mail.google.com/mail/u/0/#inbox",
      "https://mail.google.com/mail/u/0/?__bm_newtab=1#inbox"],
  ];
  for (const [original, marked] of cases) {
    const addMarker = api("addMarker");
    const removeMarker = api("removeMarker");
    assert.equal(addMarker(original), marked);
    assert.equal(removeMarker(marked), original, `round-trip failed for ${original}`);
    assert.equal(addMarker(marked), marked, "addMarker must be idempotent");
    assert.equal(removeMarker(original), original, "removeMarker must ignore clean URLs");
  }
});

test("marker removal handles first, middle, and last parameter positions", () => {
  const removeMarker = api("removeMarker");
  assert.equal(removeMarker("https://example.com/?__bm_newtab=1"), "https://example.com/");
  assert.equal(removeMarker("https://example.com/?__bm_newtab=1&a=1"), "https://example.com/?a=1");
  assert.equal(removeMarker("https://example.com/?a=1&__bm_newtab=1"), "https://example.com/?a=1");
  assert.equal(removeMarker("https://example.com/?a=1&__bm_newtab=1&b=2#x"),
    "https://example.com/?a=1&b=2#x");
  assert.equal(removeMarker("https://example.com/?a=1&__bm_newtab=1#x"),
    "https://example.com/?a=1#x");
});

test("hasMarker only recognizes the exact query parameter", () => {
  const hasMarker = api("hasMarker");
  assert.equal(hasMarker("https://example.com/?__bm_newtab=1"), true);
  assert.equal(hasMarker("https://example.com/?a=1&__bm_newtab=1#frag"), true);
  assert.equal(hasMarker("https://example.com/?x=__bm_newtab=1"), false);
  assert.equal(hasMarker("https://example.com/?__bm_newtab=10"), false);
  assert.equal(hasMarker("chrome://newtab/?__bm_newtab=1"), false);
});

test("migrateUrl converges and fullyUnmark removes duplicate layers", () => {
  const migrateUrl = api("migrateUrl");
  const fullyUnmark = api("fullyUnmark");
  assert.equal(migrateUrl("https://example.com/a?b=1#c"),
    "https://example.com/a?b=1&__bm_newtab=1#c");
  assert.equal(migrateUrl("https://example.com/a?b=1&__bm_newtab=1#c"),
    "https://example.com/a?b=1&__bm_newtab=1#c");
  assert.equal(fullyUnmark("https://example.com/?__bm_newtab=1&__bm_newtab=1#x"),
    "https://example.com/#x");
  assert.equal(fullyUnmark("https://example.com/"), "https://example.com/");
});

test("non-HTTP bookmarks are never marked", () => {
  const urls = [
    "chrome://extensions/",
    "chrome-extension://abc/popup.html",
    "about:blank",
    "file:///C:/docs/index.html",
    "javascript:(function(){window.open('https://example.com')})()",
    "mailto:someone@example.com",
  ];
  for (const url of urls) {
    assert.equal(api("canMarkUrl")(url), false, url);
    assert.equal(api("addMarker")(url), url, url);
    assert.equal(api("removeMarker")(url), url, url);
    assert.equal(api("migrateUrl")(url), url, url);
  }
});
