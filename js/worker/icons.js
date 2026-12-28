/**
 * Bookmark icons.
 *
 * The browser stores site icons per exact page address, so a marked bookmark
 * starts with a blank icon. When an address redirects, the browser also saves
 * the final page's icon for the address it came from. So one background tab
 * loads each marked address, a tab-only rule redirects it to icon.html, and
 * that page shows the icon already stored for the clean address.
 * No website is contacted. The tab only opens when an icon needs copying.
 */
const ICON_RULE_ID = 1;
const ICON_SOURCE_KEY = "iconSourceUrl";
const ICONS_CHECKED_KEY = "bookmarkIconsChecked";
const NO_ICON_URL = "https://no-icon.invalid/";
const ICON_TIMEOUT_MS = 3000;

/** The tab doing the copying. navigation.js must not treat it as a click. */
let iconTabId = null;
let iconWork = Promise.resolve();

/** Tabs opened from a bookmark, until their site icon arrives. */
const iconWatch = new Map();

/** Stored icon for an address as comparable text. Local lookup, no network. */
async function readIcon(pageUrl) {
  const query = `?pageUrl=${encodeURIComponent(pageUrl)}&size=32`;
  const response = await fetch(chrome.runtime.getURL("_favicon/") + query);
  return new Uint8Array(await response.arrayBuffer()).join();
}

async function openIconTab() {
  const tab = await chrome.tabs.create({ url: "about:blank", active: false });
  iconTabId = tab.id;
  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: [ICON_RULE_ID],
    addRules: [{
      id: ICON_RULE_ID,
      priority: 2, // Above the static cancel rule.
      action: { type: "redirect", redirect: { extensionPath: "/icon.html" } },
      condition: {
        regexFilter: NEWTAB_MARKER,
        tabIds: [iconTabId],
        resourceTypes: ["main_frame"],
      },
    }],
  });
}

async function closeIconTab() {
  if (iconTabId === null) return;
  const tabId = iconTabId;
  await chrome.tabs.remove(tabId).catch(() => {});
  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: [ICON_RULE_ID],
  }).catch(() => {});
  iconTabId = null;
}

async function copyMissingIcons(markedUrls) {
  try {
    const noIcon = await readIcon(NO_ICON_URL);
    for (const marked of new Set(markedUrls)) {
      if (!settings.enabled) break;
      const cleanUrl = fullyUnmark(marked);
      if (await readIcon(cleanUrl) === noIcon) continue;
      if (await readIcon(marked) !== noIcon) continue;

      if (iconTabId === null) await openIconTab();
      await chrome.storage.session.set({ [ICON_SOURCE_KEY]: cleanUrl });
      // Throws if the user closed the tab, which stops this batch.
      await chrome.tabs.update(iconTabId, { url: marked });
      const deadline = Date.now() + ICON_TIMEOUT_MS;
      while (Date.now() < deadline && await readIcon(marked) === noIcon) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    }
  } catch (err) {
    console.warn("[Bookmarks→NewTab] Could not copy bookmark icons:", err);
  } finally {
    await closeIconTab();
  }
}

/** Batches run one after another, so there is never more than one icon tab. */
function restoreBookmarkIcons(markedUrls) {
  if (markedUrls.length > 0) {
    iconWork = iconWork.then(() => copyMissingIcons(markedUrls));
  }
  return iconWork;
}

/** Once per browser session: fix bookmarks that were marked earlier. */
async function checkAllBookmarkIcons() {
  if (!settings.enabled) return;
  const stored = await chrome.storage.session.get(ICONS_CHECKED_KEY);
  if (stored?.[ICONS_CHECKED_KEY]) return;

  const marked = [];
  const collect = (nodes) => {
    for (const node of nodes) {
      if (node.children) collect(node.children);
      else if (node.url && hasMarker(node.url)) marked.push(node.url);
    }
  };
  collect(await chrome.bookmarks.getTree());
  await restoreBookmarkIcons(marked);
  await chrome.storage.session.set({ [ICONS_CHECKED_KEY]: true });
}

/** A bookmark never visited before gets its icon after its first click. */
function watchForIcon(tabId, markedUrl) {
  if (tabId !== undefined) iconWatch.set(tabId, markedUrl);
}

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (!changeInfo.favIconUrl || !iconWatch.has(tabId)) return;
  const marked = iconWatch.get(tabId);
  iconWatch.delete(tabId);
  // Give the browser a moment to store the icon it just loaded.
  setTimeout(() => restoreBookmarkIcons([marked]), 1000);
});

chrome.tabs.onRemoved.addListener((tabId) => {
  iconWatch.delete(tabId);
});
