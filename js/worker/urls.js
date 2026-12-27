// ---------------------------------------------------------------------------
// URL Helpers
// ---------------------------------------------------------------------------

/**
 * Returns true if the URL can carry the new-tab marker.
 * Only http:// and https:// URLs are handled. Internal URLs (chrome://,
 * edge://, about:, javascript:, data:, file://) keep native behavior.
 *
 * @param {string} url
 * @returns {boolean}
 */
function canMarkUrl(url) {
  return /^https?:\/\//i.test(url);
}

/**
 * Escapes special regex characters in a string.
 *
 * @param {string} str
 * @returns {string}
 */
function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Splits a URL into the part before the fragment and the fragment itself. */
function splitFragment(url) {
  const index = url.indexOf("#");
  if (index === -1) return { head: url, fragment: "" };
  return { head: url.slice(0, index), fragment: url.slice(index) };
}

/**
 * Returns true if the URL already contains our marker query parameter.
 *
 * @param {string} url
 * @returns {boolean}
 */
function hasMarker(url) {
  if (typeof url !== "string" || !canMarkUrl(url)) return false;
  const { head } = splitFragment(url);
  return new RegExp(`[?&]${escapeRegex(NEWTAB_MARKER)}(?:&|$)`).test(head);
}

/**
 * Adds the new-tab marker query parameter to a URL.
 *
 *   https://example.com/page
 *     -> https://example.com/page?__bm_newtab=1
 *   https://example.com/page?a=1#top
 *     -> https://example.com/page?a=1&__bm_newtab=1#top
 *
 * The marker is appended immediately before the fragment (if any), so the
 * fragment and all existing query parameters are preserved exactly.
 * If the URL already has the marker or is not http(s), it is returned as-is.
 *
 * @param {string} url  The original bookmark URL.
 * @returns {string}    The marked URL.
 */
function addMarker(url) {
  if (!canMarkUrl(url)) return url;
  if (hasMarker(url)) return url;

  const { head, fragment } = splitFragment(url);
  const separator = head.includes("?") ? "&" : "?";
  return `${head}${separator}${NEWTAB_MARKER}${fragment}`;
}

/**
 * Removes the new-tab marker query parameter, restoring the original URL
 * byte-for-byte (existing query parameters, encoding, and fragment survive).
 *
 *   https://example.com/page?__bm_newtab=1          -> https://example.com/page
 *   https://example.com/page?a=1&__bm_newtab=1#top  -> https://example.com/page?a=1#top
 *   https://example.com/page?__bm_newtab=1&a=1      -> https://example.com/page?a=1
 *
 * @param {string} url  The marked URL.
 * @returns {string}    The cleaned URL.
 */
function removeMarker(url) {
  if (!hasMarker(url)) return url;

  const { head, fragment } = splitFragment(url);
  const marker = escapeRegex(NEWTAB_MARKER);

  // Marker was the first (and possibly only) query parameter.
  const cleaned = head.replace(
    new RegExp(`\\?${marker}(?:&|$)`),
    (match) => (match.endsWith("&") ? "?" : "")
  );
  // Marker was appended after existing query parameters.
  const withoutMarker = cleaned.replace(
    new RegExp(`&${marker}(?=&|$)`),
    ""
  );
  return withoutMarker + fragment;
}

/**
 * Removes every marker layer from a URL. The iteration cap is a safety stop;
 * removeMarker always shrinks the string, so it cannot legitimately loop.
 *
 * @param {string} url
 * @returns {string}
 */
function fullyUnmark(url) {
  let clean = url;
  for (let i = 0; i < 5 && hasMarker(clean); i++) {
    const next = removeMarker(clean);
    if (next === clean) break;
    clean = next;
  }
  return clean;
}

/**
 * Brings a bookmark URL up to the current marking scheme.
 * Unmarking and re-marking is idempotent, so it is safe to run on every
 * install, update, or enable. Already marked URLs are left unchanged.
 *
 * @param {string} url  The stored bookmark URL, marked or not.
 * @returns {string}    The URL as the current scheme would write it.
 */
function migrateUrl(url) {
  if (!canMarkUrl(url)) return url;
  return addMarker(fullyUnmark(url));
}

/**
 * Returns true if the URL is an empty / new-tab page.
 * When the user clicks a bookmark from such a page, we load the bookmark
 * in that tab instead of opening an unnecessary second tab.
 *
 * @param {string|undefined} url
 * @returns {boolean}
 */
function isNewTabPage(url) {
  if (!url) return true;
  const lower = url.toLowerCase();
  return (
    lower === "" ||
    lower === "about:blank" ||
    lower.startsWith("chrome://newtab") ||
    lower.startsWith("chrome://new-tab-page") ||
    lower.startsWith("edge://newtab")
  );
}

/**
 * A 204 does not create the download that previously doomed newly opened tabs.
 * Reuse committed blank pages, or an uncommitted tab for this navigation.
 * Never treat an unavailable Tab.url as evidence that an existing tab is blank.
 */
function isReusableBlankTab(tab, markedUrl) {
  if (!tab) return false;
  if (tab.url === "") {
    // The 204 may already have cleared pendingUrl before tabs.get resolves.
    return !tab.pendingUrl || tab.pendingUrl === markedUrl ||
      tab.pendingUrl === CANCEL_URL;
  }
  return typeof tab.url === "string" && isNewTabPage(tab.url);
}
