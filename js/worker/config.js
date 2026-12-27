/**
 * Query marker injected into bookmark URLs.
 *
 * HTTP(S) bookmarks are stored as:
 *   https://example.com/path?x=1&__bm_newtab=1#section
 *
 * The marker is a normal query parameter, so it never changes the URL's
 * username, password, host, or login flow. A declarativeNetRequest rule
 * matches it before the request reaches the site, redirects the navigation
 * to the local 204 endpoint, and the extension opens the clean URL in a
 * new tab. The parameter is stripped with string operations so the original
 * URL is restored byte-for-byte (including fragments and existing queries).
 */
const NEWTAB_PARAM = "__bm_newtab";
const NEWTAB_VALUE = "1";
const NEWTAB_MARKER = `${NEWTAB_PARAM}=${NEWTAB_VALUE}`;

/** ID of the static declarativeNetRequest ruleset declared in manifest.json */
const RULESET_ID = "newtab_redirect";

/** Default Settings */
const DEFAULT_SETTINGS = {
  enabled: true,          // Extension active by default
  focusNewTab: true,      // Switch focus to the newly opened tab
  position: "end",        // Where to place the new tab: "end" | "right"
};

/** Opened by the browser after removal. No identifiers or data are added to it. */
const UNINSTALL_URL = "https://snw.com.au/demos/one-click-bookmarks-removed";
