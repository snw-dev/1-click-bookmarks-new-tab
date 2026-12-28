/**
 * "Get missing icons" button in the popup.
 *
 * Runs only when the user clicks it. Bookmarks the browser has no icon for are
 * grouped by site, each site is asked once for its icon (no cookies, no
 * referrer), and the result is stored through the icon tab in icons.js.
 */
const ICON_FETCH_TIMEOUT_MS = 8000;
const ICON_FETCH_PARALLEL = 6;
const MAX_ICON_BYTES = 1024 * 1024;
const MAX_SVG_BYTES = 30 * 1024;

/** phase: "idle" | "finding" | "saving" | "done". Read by the popup. */
let iconFetch = { phase: "idle" };

async function fetchFromSite(url) {
  const response = await fetch(url, {
    credentials: "omit",
    referrerPolicy: "no-referrer",
    signal: AbortSignal.timeout(ICON_FETCH_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response;
}

async function toDataUrl(blob, type) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `data:${type};base64,${btoa(binary)}`;
}

/** Downloads an image as a small data URL. Throws if it is not an image. */
async function downloadIcon(url) {
  const blob = await (await fetchFromSite(url)).blob();
  if (blob.type.startsWith("image/svg") && blob.size <= MAX_SVG_BYTES) {
    return toDataUrl(blob, "image/svg+xml"); // Workers cannot draw SVG.
  }
  if (blob.size > MAX_ICON_BYTES) throw new Error("Icon too large");
  const bitmap = await createImageBitmap(blob);
  const canvas = new OffscreenCanvas(32, 32);
  const context = canvas.getContext("2d");
  context.imageSmoothingQuality = "high";
  context.drawImage(bitmap, 0, 0, 32, 32);
  bitmap.close();
  return toDataUrl(await canvas.convertToBlob({ type: "image/png" }), "image/png");
}

/** Icon addresses named by a page's <link rel="icon"> tags, in page order. */
function findIconLinks(html, baseUrl) {
  const links = [];
  for (const [tag] of html.matchAll(/<link\b[^>]*>/gi)) {
    const attribute = (name) => {
      const match = tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
      return match ? (match[1] ?? match[2] ?? match[3]) : "";
    };
    const rel = attribute("rel").toLowerCase().split(/\s+/);
    const href = attribute("href").replaceAll("&amp;", "&");
    if (!href || !rel.some((word) => word === "icon" || word === "apple-touch-icon")) continue;
    try {
      const url = new URL(href, baseUrl);
      if (/^(https?|data):$/.test(url.protocol)) links.push(url.href);
    } catch { /* Ignore a malformed address. */ }
  }
  return links;
}

/** The site's icon as a data URL, or null. */
async function findSiteIcon(origin) {
  try {
    return await downloadIcon(`${origin}/favicon.ico`);
  } catch { /* Many sites only name their icon in the page. */ }
  try {
    const page = await fetchFromSite(`${origin}/`);
    const links = findIconLinks(await page.text(), page.url || `${origin}/`);
    for (const link of links.slice(0, 3)) {
      try {
        return await downloadIcon(link);
      } catch { /* Try the next one. */ }
    }
  } catch { /* Site is gone or refused. */ }
  return null;
}

async function runIconFetch() {
  // Finish free copies first, so sites are only asked for what is left.
  const marked = await listMarkedBookmarks();
  await restoreBookmarkIcons(marked);

  const copied = await readCopiedIcons();
  const sites = new Map();
  for (const url of marked) {
    if (copied.has(url)) continue;
    const { origin } = new URL(url);
    if (!sites.has(origin)) sites.set(origin, []);
    sites.get(origin).push(url);
  }

  iconFetch = { phase: "finding", done: 0, total: sites.size };
  const found = new Map();
  const queue = [...sites];
  await Promise.all(Array.from({ length: ICON_FETCH_PARALLEL }, async () => {
    while (queue.length > 0 && settings.enabled) {
      const [origin, urls] = queue.shift();
      const icon = await findSiteIcon(origin);
      if (icon) for (const url of urls) found.set(url, icon);
      iconFetch.done++;
      // Any extension call keeps the worker alive through a long list.
      await chrome.storage.session.get(ICONS_CHECKED_KEY);
    }
  }));

  iconFetch = { phase: "saving" };
  await restoreBookmarkIcons([...found.keys()], found);
  const after = await readCopiedIcons();
  const missing = [...sites.values()].flat();
  const added = missing.filter((url) => after.has(url)).length;
  iconFetch = { phase: "done", added, missing: missing.length - added };
}

function startIconFetch() {
  if (iconFetch.phase === "finding" || iconFetch.phase === "saving") return;
  iconFetch = { phase: "finding", done: 0, total: 0 };
  runIconFetch().catch((err) => {
    console.warn("[Bookmarks→NewTab] Could not get missing icons:", err);
    iconFetch = { phase: "failed" };
  });
}

/** Popup messages: "fetchMissingIcons" starts a run, "getIconFetch" reads it. */
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type !== "fetchMissingIcons" && message.type !== "getIconFetch") return false;
  settingsReady.then(() => {
    if (message.type === "fetchMissingIcons" && settings.enabled) startIconFetch();
    sendResponse(iconFetch);
  });
  return true;
});
