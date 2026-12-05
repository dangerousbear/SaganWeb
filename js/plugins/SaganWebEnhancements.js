/*:
 * @target MZ
 * @plugindesc Web enhancements for Sagan: WASD controls, Mute/Fullscreen HUD, audio unlock, and private-browsing storage safety.
 * @author SaganWeb
 */

(() => {
    "use strict";

    // 1. Add WASD movement alongside Arrow keys (preserve existing mappings for other keys if desired;
    //    note: RMMZ maps 87='pagedown' by default, which is unused in Sagan's puzzle gameplay).
    Input.keyMapper[87] = "up";    // W
    Input.keyMapper[65] = "left";  // A
    Input.keyMapper[83] = "down";  // S
    Input.keyMapper[68] = "right"; // D

    // 2. Guard browser IndexedDB / localforage against private-browsing rejections
    const _StorageManager_saveToForage = StorageManager.saveToForage;
    StorageManager.saveToForage = function(saveName, zip) {
        return _StorageManager_saveToForage.call(this, saveName, zip).catch(err => {
            console.warn("Web storage unavailable (save skipped):", err);
            return 0;
        });
    };

    const _StorageManager_loadFromForage = StorageManager.loadFromForage;
    StorageManager.loadFromForage = function(saveName) {
        return _StorageManager_loadFromForage.call(this, saveName).catch(() => null);
    };

    const _StorageManager_updateForageKeys = StorageManager.updateForageKeys;
    StorageManager.updateForageKeys = function() {
        return _StorageManager_updateForageKeys.call(this).catch(() => {
            this._forageKeys = [];
            this._forageKeysUpdated = true;
            return 0;
        });
    };

    // 3. Mute & Fullscreen HUD + AudioContext autoplay unlock
    const MUTE_STORAGE_KEY = "saganweb.muted";
    let muted = false;
    try {
        muted = window.sessionStorage.getItem(MUTE_STORAGE_KEY) === "1";
    } catch (_e) {
        muted = false;
    }

    function applyMuteState() {
        if (typeof WebAudio !== "undefined" && typeof WebAudio.setMasterVolume === "function") {
            WebAudio.setMasterVolume(muted ? 0 : 1);
        }
        const muteBtn = document.getElementById("sagan-mute-btn");
        if (muteBtn) {
            muteBtn.setAttribute("aria-pressed", muted ? "true" : "false");
            muteBtn.textContent = muted ? "Unmute (M)" : "Mute (M)";
        }
    }

    function toggleMute() {
        muted = !muted;
        try {
            window.sessionStorage.setItem(MUTE_STORAGE_KEY, muted ? "1" : "0");
        } catch (_e) {
            // Ignore storage restrictions
        }
        applyMuteState();
    }

    function toggleFullscreen() {
        if (typeof Graphics !== "undefined" && typeof Graphics._switchFullScreen === "function") {
            Graphics._switchFullScreen();
            return;
        }
        if (!document.fullscreenElement) {
            document.documentElement.requestFullscreen?.().catch(() => {});
        } else {
            document.exitFullscreen?.().catch(() => {});
        }
    }

    function unlockAudio() {
        if (typeof WebAudio !== "undefined" && WebAudio._context && WebAudio._context.state === "suspended") {
            WebAudio._context.resume().catch(() => {});
        }
    }

    // Re-apply mute state once WebAudio initializes
    const _WebAudio_initialize = WebAudio.initialize;
    WebAudio.initialize = function() {
        const result = _WebAudio_initialize.apply(this, arguments);
        applyMuteState();
        return result;
    };

    function setupHud() {
        const hud = document.getElementById("sagan-hud");
        const muteBtn = document.getElementById("sagan-mute-btn");
        const fsBtn = document.getElementById("sagan-fullscreen-btn");

        if (hud) {
            // Prevent HUD clicks/touches from reaching RMMZ's document-level TouchInput handlers
            for (const evtName of ["mousedown", "mouseup", "pointerdown", "pointerup", "touchstart", "touchend", "click"]) {
                hud.addEventListener(evtName, e => e.stopPropagation());
            }
        }

        if (muteBtn) {
            muteBtn.addEventListener("click", e => {
                e.preventDefault();
                unlockAudio();
                toggleMute();
                muteBtn.blur();
            });
        }

        if (fsBtn) {
            fsBtn.addEventListener("click", e => {
                e.preventDefault();
                unlockAudio();
                toggleFullscreen();
                fsBtn.blur();
            });
        }

        applyMuteState();
    }

    window.addEventListener("keydown", e => {
        unlockAudio();
        if (e.keyCode === 77 && !e.ctrlKey && !e.metaKey && !e.altKey) { // M
            e.preventDefault();
            toggleMute();
        }
    });

    for (const evtName of ["pointerdown", "touchstart"]) {
        window.addEventListener(evtName, unlockAudio, { passive: true });
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", setupHud);
    } else {
        setupHud();
    }
})();
