// ─── Enable / Disable Logic ─────────────────────────────────────────────────

/**
 * Activates the extension: prefixes all bookmarks and enables the
 * declarativeNetRequest redirect rule.
 */
async function enableExtension() {
  // Enable the redirect rule
  await chrome.declarativeNetRequest.updateEnabledRulesets({
    enableRulesetIds: [RULESET_ID],
  });

  // Add prefix to all bookmarks
  await prefixAllBookmarks();
}

/**
 * Deactivates the extension: strips the prefix from all bookmarks and
 * disables the redirect rule.
 */
async function disableExtension() {
  await pendingMarksReady;
  await cancelPendingBookmarkMarks();
  // Remove prefix from all bookmarks first (so they work normally)
  await unprefixAllBookmarks();

  // Disable the redirect rule
  await chrome.declarativeNetRequest.updateEnabledRulesets({
    disableRulesetIds: [RULESET_ID],
  });

  handledTabs.clear();
  forgetCopiedIcons();
}

/**
 * Enable/disable work runs strictly one at a time. Overlapping runs could let a
 * slow disable switch the ruleset off after a newer enable had switched it on.
 */
let stateChange = Promise.resolve();
let pendingStateChanges = 0;

function queueStateChange(run) {
  pendingStateChanges++;
  const result = stateChange.then(run).finally(() => { pendingStateChanges--; });
  stateChange = result.catch((err) => {
    console.warn("[Bookmarks→NewTab] Could not change enabled state:", err);
  });
  return result;
}

/** Applies whatever settings.enabled is when this run's turn comes. */
function applyEnabledState() {
  return queueStateChange(() =>
    settings.enabled ? enableExtension() : disableExtension()
  );
}

// ─── Message Listener (Popup ↔ Background Communication) ────────────────────

/**
 * Handles messages from the popup UI for reading/writing settings.
 *
 * Supported message types:
 *   - { type: "getSettings" }           → returns current settings
 *   - { type: "updateSettings", data }  → merges data into settings and
 *                                          triggers enable/disable if the
 *                                          "enabled" flag changed; replies
 *                                          once that work has finished
 *   - { type: "waitUntilIdle" }         → replies when no enable/disable runs
 */
async function applySettingsUpdate(data) {
  // On a cold worker the in-memory value is still DEFAULT_SETTINGS; merging
  // into that would overwrite the user's stored choices.
  await settingsReady;
  const previousEnabled = settings.enabled;
  settings = { ...settings, ...data };
  const changed = settings.enabled !== previousEnabled;
  const applied = changed ? applyEnabledState() : null;
  await saveSettings();
  await applied;
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  let work;
  if (message.type === "getSettings") {
    work = settingsReady;
  } else if (message.type === "updateSettings") {
    work = applySettingsUpdate(message.data);
  } else if (message.type === "waitUntilIdle") {
    work = settingsReady.then(() => stateChange);
  } else {
    return false;
  }

  work.then(
    () => sendResponse({ settings, busy: pendingStateChanges > 0 }),
    (err) => {
      console.warn("[Bookmarks→NewTab] Could not apply settings:", err);
      sendResponse({ settings, busy: false, error: String(err) });
    }
  );
  return true; // sendResponse is called asynchronously
});

// ─── Listen for storage changes (sync across popup & background) ─────────────
chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area === "sync" && changes.settings) {
    // Wait for the stored settings before comparing. On a cold worker the
    // in-memory value is still DEFAULT_SETTINGS (enabled: true), so a synced
    // enabled:true would look like "no transition" and the enable would be
    // skipped — leaving the ruleset off and the bookmarks unmarked.
    await settingsReady;

    const previousEnabled = settings.enabled;
    settings = { ...DEFAULT_SETTINGS, ...changes.settings.newValue };

    // If the enabled state changed (e.g. toggled from another device),
    // apply the change on this device too.
    if (settings.enabled !== previousEnabled) {
      applyEnabledState().catch(() => {}); // already logged by the queue
    }
  }
});

// ─── Extension Lifecycle Events ──────────────────────────────────────────────

/**
 * Runs when the extension is installed or updated.
 * On fresh install: prefix all bookmarks.
 * On update: re-prefix to catch any bookmarks added while the extension
 *            was not running.
 */
chrome.runtime.onInstalled.addListener(async (details) => {
  // Say up front how to undo the marking: once Chrome has switched the extension
  // off or removed it, no code of ours can run to restore the bookmarks.
  if (details.reason === "install") {
    chrome.tabs.create({ url: chrome.runtime.getURL("welcome.html") }).catch(() => {});
  }

  await settingsReady;

  if (settings.enabled) {
    await applyEnabledState();
  }

  console.log(
    `[Bookmarks→NewTab] Extension ${details.reason}. ` +
    `Enabled: ${settings.enabled}`
  );
});

// ─── Initialization (Service Worker Startup) ─────────────────────────────────
// Listeners are registered synchronously; no periodic keep-alive is required.

/**
 * Brings the declarativeNetRequest ruleset in line with the stored setting.
 *
 * The static ruleset's enabled state is persisted PER PROFILE by Chrome, but it
 * was only ever written on an enable/disable transition — never checked at
 * startup. Bookmark markers, by contrast, travel between machines through
 * Chrome bookmark sync, because the marker lives in the bookmark URL itself.
 *
 * So a profile could end up holding fully marked, synced bookmarks while its
 * ruleset sat disabled. The rule then never matches, no 204 is returned,
 * and the source tab visibly navigates and gets restored instead —
 * the extension appears to "work" while behaving completely differently from
 * the machine the bookmarks came from.
 *
 * Reconciling on every worker start makes the two states converge on their own.
 */
async function reconcileRuleset() {
  try {
    const enabledRulesets =
      await chrome.declarativeNetRequest.getEnabledRulesets();
    const ruleIsOn = enabledRulesets.includes(RULESET_ID);

    if (settings.enabled && !ruleIsOn) {
      console.warn(
        "[Bookmarks→NewTab] Ruleset was disabled but settings say enabled — re-enabling."
      );
      await chrome.declarativeNetRequest.updateEnabledRulesets({
        enableRulesetIds: [RULESET_ID],
      });
    } else if (!settings.enabled && ruleIsOn) {
      console.warn(
        "[Bookmarks→NewTab] Ruleset was enabled but settings say paused — disabling."
      );
      await chrome.declarativeNetRequest.updateEnabledRulesets({
        disableRulesetIds: [RULESET_ID],
      });
    }
  } catch (err) {
    console.warn("[Bookmarks→NewTab] Could not reconcile ruleset:", err);
  }
}

/**
 * Finishes a pause that was cut short (browser closed, worker stopped, or marked
 * bookmarks synced in later). Only reads the tree when there is nothing to fix.
 */
async function restoreLeftoversWhilePaused() {
  if (settings.enabled) return;
  try {
    await unprefixAllBookmarks();
  } catch (err) {
    console.warn("[Bookmarks→NewTab] Could not restore leftover bookmarks:", err);
  }
}

async function init() {
  // finally, not a plain call: if the settings read ever throws, the gate must
  // still open. A permanently-pending settingsReady would hang every bookmark
  // listener for the life of the worker.
  try {
    await loadSettings();
  } finally {
    // Release the bookmark-mutating listeners now that settings are real.
    // Done before the awaits below so a queued bookmark event is not held up
    // by ruleset reconciliation.
    markSettingsReady();
  }

  // Re-arm pending work; startup is not evidence that the save bubble closed.
  await drainPendingBookmarkMarks();

  try {
    await reconcileBookmarkSession();
  } catch (err) {
    console.warn("[Bookmarks→NewTab] Could not reconcile bookmark session:", err);
  }

  // Make sure the redirect rule matches the stored enabled state. Cheap (one
  // read, a write only on drift). Navigation can already be in flight here;
  // this reconciliation is not a guarantee that the first request was redirected.
  await queueStateChange(async () => {
    await restoreLeftoversWhilePaused();
    await reconcileRuleset();
  });

  await checkAllBookmarkIcons().catch((err) => {
    console.warn("[Bookmarks→NewTab] Could not check bookmark icons:", err);
  });
}

// Explains how to clean up bookmarks if the extension is removed without pausing.
chrome.runtime.setUninstallURL(UNINSTALL_URL).catch(() => {});

init();
console.log("[Bookmarks→NewTab] Service worker initialized.");
