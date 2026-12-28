/** Shows the icon stored for the clean address (see js/worker/icons.js). */
chrome.storage.session.get("iconSourceUrl").then(({ iconSourceUrl }) => {
  if (!iconSourceUrl) return;
  const link = document.createElement("link");
  link.rel = "icon";
  link.href = chrome.runtime.getURL("_favicon/") +
    `?pageUrl=${encodeURIComponent(iconSourceUrl)}&size=32`;
  document.head.append(link);
});

// Normally the worker moves on or closes this tab well before this. It covers
// a stopped worker and a tab reopened from history.
setTimeout(async () => {
  const tab = await chrome.tabs.getCurrent();
  if (tab) chrome.tabs.remove(tab.id);
}, 10000);
