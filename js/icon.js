/** Shows the icon chosen by the worker (see js/worker/icons.js). */
chrome.storage.session.get("iconSourceUrl").then(({ iconSourceUrl }) => {
  if (!iconSourceUrl) return;
  const link = document.createElement("link");
  link.rel = "icon";
  link.href = iconSourceUrl;
  document.head.append(link);
});

// Normally the worker moves on or closes this tab well before this. It covers
// a stopped worker and a tab reopened from history.
setTimeout(async () => {
  const tab = await chrome.tabs.getCurrent();
  if (tab) chrome.tabs.remove(tab.id);
}, 10000);
