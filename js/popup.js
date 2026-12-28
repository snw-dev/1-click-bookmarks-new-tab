/**
 * =============================================================================
 * 1-Click Bookmarks in New Tab - Popup Script
 * =============================================================================
 *
 * Responsibilities:
 *   - Read settings from the background service worker on popup open
 *   - Bind UI controls (toggles, position choice) to settings updates
 *   - Persist changes through chrome.runtime messages
 *   - Update visual state (status text, disabled sections) reactively
 *   - Show a brief loading indicator when toggling enabled/disabled,
 *     because the background worker needs time to rewrite all bookmarks
 *
 * All DOM access is wrapped in DOMContentLoaded for safety, although
 * the <script> tag is placed at the end of <body>.
 * =============================================================================
 */

document.addEventListener("DOMContentLoaded", () => {

  // ─── Status Text ─────────────────────────────────────────────────────

  const STATUS = {
    on:          "Bookmarks open in a new tab",
    off:         "Extension is paused",
    busyEnable:  "Enabling… marking bookmarks",
    busyDisable: "Disabling… restoring bookmark URLs",
    failed:      "Something went wrong. Try again",
  };

  // ─── DOM References ──────────────────────────────────────────────────
  const powerButton     = document.getElementById("power-button");
  const focusToggle     = document.getElementById("focus-toggle");
  const positionRadios  = document.querySelectorAll('input[name="position"]');
  const statusText      = document.getElementById("status-text");
  const iconsButton     = document.getElementById("icons-button");
  const iconsStatus     = document.getElementById("icons-status");
  const settingsSection = document.getElementById("settings-section");

  /** Last state confirmed by the background; the button switches to the opposite. */
  let enabled = true;

  // ─── Initialise UI from stored settings ──────────────────────────────

  /**
   * Fetches current settings from the background worker and applies them
   * to the popup's UI controls.
   */
  async function initUI() {
    powerButton.disabled = true;
    try {
      let response = await chrome.runtime.sendMessage({ type: "getSettings" });
      if (response?.settings) applySettingsToUI(response.settings);
      if (response?.busy) {
        // Reopened while an earlier on/off change is still rewriting bookmarks.
        updateVisualState(response.settings.enabled, true);
        response = await chrome.runtime.sendMessage({ type: "waitUntilIdle" });
        if (response?.settings) applySettingsToUI(response.settings);
      }
    } catch (err) {
      console.warn("[Popup] Could not load settings:", err);
    } finally {
      powerButton.disabled = false;
    }
  }

  /**
   * Maps a settings object → DOM control states.
   * @param {Object} s  The settings object from background.js
   */
  function applySettingsToUI(s) {
    enabled                = s.enabled;
    focusToggle.checked    = s.focusNewTab;
    positionRadios.forEach((radio) => { radio.checked = radio.value === s.position; });
    document.body.dataset.focus = s.focusNewTab;
    document.body.dataset.position = s.position;
    updateVisualState(s.enabled);
  }

  /**
   * Toggles the visual "enabled / disabled" appearance of the popup.
   * @param {boolean} isEnabled
   * @param {boolean} [isBusy=false]  If true, show a "working" message
   */
  function updateVisualState(isEnabled, isBusy = false) {
    if (isBusy) {
      statusText.textContent = isEnabled ? STATUS.busyEnable : STATUS.busyDisable;
      statusText.classList.remove("power__status--off");
      statusText.classList.add("power__status--busy");
    } else if (isEnabled) {
      statusText.textContent = STATUS.on;
      statusText.classList.remove("power__status--off");
      statusText.classList.remove("power__status--busy");
    } else {
      statusText.textContent = STATUS.off;
      statusText.classList.add("power__status--off");
      statusText.classList.remove("power__status--busy");
    }

    document.body.dataset.enabled = isEnabled;
    powerButton.textContent = isEnabled ? "Pause and restore bookmarks" : "Turn on";

    // Grey out settings when disabled
    settingsSection.classList.toggle("settings--disabled", !isEnabled);
    iconsButton.parentElement.hidden = !isEnabled;
  }

  // ─── Event Handlers ──────────────────────────────────────────────────

  /**
   * Sends a partial settings update to the background worker.
   * Returns a promise that resolves when the background acknowledges.
   * @param {Object} partial  Key–value pairs to merge into settings
   * @returns {Promise}
   */
  function updateSetting(partial) {
    return chrome.runtime.sendMessage({
      type: "updateSettings",
      data: partial,
    });
  }

  /**
   * Main pause / turn on button.
   * Toggling enabled/disabled triggers a full bookmark rewrite in the
   * background, so we show a brief busy state and disable the button
   * to prevent rapid clicking.
   */
  powerButton.addEventListener("click", async () => {
    const isEnabled = !enabled;

    // Stay busy until the background replies that the work has finished
    powerButton.disabled = true;
    updateVisualState(isEnabled, true);

    try {
      const response = await updateSetting({ enabled: isEnabled });
      if (response?.error) throw new Error(response.error);
      enabled = isEnabled;
      updateVisualState(isEnabled);
    } catch (err) {
      console.warn("[Popup] Failed to update enabled state:", err);
      statusText.textContent = STATUS.failed;
    } finally {
      powerButton.disabled = false;
    }
  });

  // Focus new tab toggle
  focusToggle.addEventListener("change", () => {
    document.body.dataset.focus = focusToggle.checked;
    updateSetting({ focusNewTab: focusToggle.checked });
  });

  // Tab position choice
  positionRadios.forEach((radio) => radio.addEventListener("change", () => {
    document.body.dataset.position = radio.value;
    updateSetting({ position: radio.value });
  }));

  // ─── Missing icons ───────────────────────────────────────────────────

  function iconsMessage(state) {
    if (state.phase === "finding") {
      return state.total ? `Asking sites: ${state.done} of ${state.total}` : "Checking your bookmarks…";
    }
    if (state.phase === "saving") return "Saving icons. A tab opens, then closes itself.";
    if (state.phase === "failed") return STATUS.failed;
    if (state.added + state.missing === 0) return "No icons are missing.";
    const none = state.missing ? ` No icon found for ${state.missing}.` : "";
    return `Icons added: ${state.added}.${none}`;
  }

  /** The run lives in the background, so a reopened popup picks it up again. */
  async function followIcons(type) {
    try {
      let state = await chrome.runtime.sendMessage({ type });
      while (state && state.phase !== "idle") {
        const running = state.phase === "finding" || state.phase === "saving";
        iconsButton.disabled = running;
        iconsStatus.textContent = iconsMessage(state);
        if (!running) return;
        await new Promise((resolve) => setTimeout(resolve, 400));
        state = await chrome.runtime.sendMessage({ type: "getIconFetch" });
      }
    } catch (err) {
      console.warn("[Popup] Could not get missing icons:", err);
      iconsStatus.textContent = STATUS.failed;
    }
    iconsButton.disabled = false;
  }

  iconsButton.addEventListener("click", () => followIcons("fetchMissingIcons"));

  // ─── Kick off ────────────────────────────────────────────────────────
  initUI();
  followIcons("getIconFetch");
});
