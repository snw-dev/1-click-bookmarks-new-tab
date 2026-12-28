# 1-Click Bookmarks in New Tab

A free extension for Chrome and Microsoft Edge. Left-click a bookmark and it
opens in a new tab. The page you were on stays put, with its form data and
scroll position.

Download and screenshots: https://snw.com.au/demos/one-click-bookmarks

> **Before you turn it off or remove it**, choose **Pause and restore bookmarks**
> in the popup and wait for "Extension is paused". Once the browser has turned the
> extension off, it can no longer clean up your bookmarks.

## Install

1. [Download the zip](https://snw.com.au/downloads/1-click-bookmarks.zip) and
   extract it to a folder you will keep. The browser runs it from there.
2. Open `chrome://extensions`, or `edge://extensions` in Edge.
3. Turn on **Developer mode**.
4. Choose **Load unpacked** and pick the `1-click-bookmarks` folder.

## Using it

Click the toolbar icon to open the popup:

- **Pause and restore bookmarks**: puts every bookmark back to its original
  address and stops the extension working. The button then becomes **Turn on**.
- **Focus new tab**: switch to the new tab (default), or open it in the background.
- **New tab position**: end of the tab bar (default), or next to the current tab.
- **Get missing icons**: asks each bookmarked site that has no icon yet for one.
  This is the only time the extension contacts those sites itself, and only when
  you click it. No cookies are sent.

If you removed it without pausing, install it again, pause it, then remove it.

## How it works

While it is on, the extension adds a query parameter to every HTTP(S) bookmark:

```
https://example.com/path?a=1#top
  -> https://example.com/path?a=1&__bm_newtab=1#top
```

1. A `declarativeNetRequest` rule matches the parameter and redirects the
   navigation to the extension's own `cancel.html`. The service worker answers
   with HTTP 204 (No Content), so the current tab does not change.
2. `webNavigation.onBeforeNavigate` sees the same address, removes the parameter
   and opens the original address in a new tab.
3. If the current tab is blank or a new tab page, that tab is used instead.

This happens before any request leaves the browser, so websites do not see the
parameter while the extension is running. Existing parameters, encoding and
fragments are kept exactly as they were. `javascript:`, `chrome://` and `file://`
bookmarks are never changed.

## Good to know

- **Sync:** bookmarks synced to a phone or another computer carry the parameter
  too. They still open, but if the extension is not running there, the website
  sees it.
- **Private windows:** the same applies unless you allow the extension to run in
  Incognito or InPrivate.
- **New bookmarks** are changed about 5 seconds after you save them, and only once
  you have left that page, so the browser's bookmark editor is not disturbed.
- **"Leave site?" pages:** pages that react to being closed can still react to the
  click, such as some streaming sites. Use Ctrl+click or middle-click there.

## Permissions

| Permission | Why |
| --- | --- |
| `bookmarks` | Add the parameter to bookmarks, and remove it again |
| `tabs` | Open the new tab in the right place, and spot blank tabs |
| `webNavigation` | Notice when a bookmark is clicked |
| `declarativeNetRequest` and access to all sites | Stop the current tab changing, whichever site the bookmark is for |
| `storage` | Remember your settings |
| `favicon` | Keep site icons on your bookmarks (read from the browser) |

It has no analytics and sends no data to us. Removing it opens a
[help page](https://snw.com.au/demos/one-click-bookmarks-removed) on our site.
[Privacy policy](https://snw.com.au/privacy/one-click-bookmarks).

## Development

Needs Node.js.

```
npm install
npm run check   # syntax, manifest, rules and package checks
npm run build   # writes the extension to dist/extension
```

Load `dist/extension` with **Load unpacked**, and reload it on the extensions page
after each build. The files that ship are listed in `scripts/project.mjs`.

Icons are made from one large image with
`python scripts/make-icons.py <source image>` (needs Pillow and NumPy).

## Licence

MIT. See [LICENSE](LICENSE).
