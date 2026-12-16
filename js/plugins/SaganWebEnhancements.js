/*:
 * @target MZ
 * @plugindesc Web & mobile enhancements for Sagan: WASD controls, responsive mobile scaling, iOS audio unlock, virtual touch pad, Mute/Fullscreen HUD, and private-browsing storage safety.
 * @author SaganWeb
 */

(() => {
    "use strict";

    // 1. Add WASD movement alongside Arrow keys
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

    // 3. Responsive viewport scaling (supports iPadOS, mobile browsers, visualViewport, and rotation)
    Graphics._defaultStretchMode = function() {
        return true;
    };

    Graphics._stretchWidth = function() {
        if (window.visualViewport && window.visualViewport.width > 0) {
            return Math.floor(window.visualViewport.width);
        }
        return document.documentElement.clientWidth || window.innerWidth;
    };

    Graphics._stretchHeight = function() {
        if (window.visualViewport && window.visualViewport.height > 0) {
            return Math.floor(window.visualViewport.height);
        }
        return document.documentElement.clientHeight || window.innerHeight;
    };

    // Standards-compliant fullscreen with webkit/moz fallbacks
    function getFullscreenElement() {
        return (
            document.fullscreenElement ||
            document.webkitFullscreenElement ||
            document.mozFullScreenElement ||
            null
        );
    }

    function isFullscreenSupported() {
        const el = document.documentElement;
        return !!(
            document.fullscreenEnabled ||
            document.webkitFullscreenEnabled ||
            document.mozFullScreenEnabled ||
            el.requestFullscreen ||
            el.webkitRequestFullscreen ||
            el.mozRequestFullScreen
        );
    }

    Graphics._isFullScreen = function() {
        return !!getFullscreenElement();
    };

    Graphics._requestFullScreen = function() {
        const el = document.documentElement;
        if (el.requestFullscreen) {
            el.requestFullscreen().catch(() => {});
        } else if (el.webkitRequestFullscreen) {
            el.webkitRequestFullscreen();
        } else if (el.mozRequestFullScreen) {
            el.mozRequestFullScreen();
        }
    };

    Graphics._cancelFullScreen = function() {
        if (document.exitFullscreen) {
            document.exitFullscreen().catch(() => {});
        } else if (document.webkitExitFullscreen) {
            document.webkitExitFullscreen();
        } else if (document.mozCancelFullScreen) {
            document.mozCancelFullScreen();
        }
    };

    function refreshViewport() {
        if (typeof Graphics !== "undefined" && typeof Graphics._updateAllElements === "function") {
            Graphics._updateAllElements();
        }
    }

    if (window.visualViewport) {
        window.visualViewport.addEventListener("resize", refreshViewport);
    }
    window.addEventListener("orientationchange", () => {
        refreshViewport();
        setTimeout(refreshViewport, 150);
    });

    // 4. Mute state & iOS Safari WebAudio unlock
    const MUTE_STORAGE_KEY = "saganweb.muted";
    const PAD_STORAGE_KEY = "saganweb.touchpad";
    let muted = false;
    try {
        muted = window.sessionStorage.getItem(MUTE_STORAGE_KEY) === "1";
    } catch (_e) {
        muted = false;
    }

    let silentBufferPlayed = false;

    function playSilentBuffer(ctx) {
        if (silentBufferPlayed || !ctx) {
            return;
        }
        try {
            const buffer = ctx.createBuffer(1, 1, 22050);
            const source = ctx.createBufferSource();
            source.buffer = buffer;
            source.connect(ctx.destination);
            source.start(0);
            silentBufferPlayed = true;
        } catch (_e) {
            // Will retry on next user gesture
        }
    }

    function unlockAudio() {
        if (typeof WebAudio === "undefined" || !WebAudio._context) {
            return;
        }
        const ctx = WebAudio._context;
        if (ctx.state === "suspended") {
            ctx.resume().then(() => playSilentBuffer(ctx)).catch(() => {});
        } else if (ctx.state === "running") {
            playSilentBuffer(ctx);
        }
    }

    function applyMuteState() {
        if (typeof WebAudio !== "undefined" && typeof WebAudio.setMasterVolume === "function") {
            WebAudio.setMasterVolume(muted ? 0 : 1);
        }
        const muteBtn = document.getElementById("sagan-mute-btn");
        if (muteBtn) {
            muteBtn.setAttribute("aria-pressed", muted ? "true" : "false");
            muteBtn.textContent = muted ? "Ljud på (M)" : "Tysta (M)";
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

    function updateFullscreenButton() {
        const fsBtn = document.getElementById("sagan-fullscreen-btn");
        if (!fsBtn) {
            return;
        }
        if (!isFullscreenSupported()) {
            fsBtn.hidden = true;
            return;
        }
        const active = !!getFullscreenElement();
        fsBtn.setAttribute("aria-pressed", active ? "true" : "false");
        fsBtn.textContent = active ? "Avsluta helskärm" : "Helskärm";
    }

    function toggleFullscreen() {
        if (typeof Graphics !== "undefined" && typeof Graphics._switchFullScreen === "function") {
            Graphics._switchFullScreen();
            return;
        }
        if (!getFullscreenElement()) {
            Graphics._requestFullScreen();
        } else {
            Graphics._cancelFullScreen();
        }
    }

    const _WebAudio_initialize = WebAudio.initialize;
    WebAudio.initialize = function() {
        const result = _WebAudio_initialize.apply(this, arguments);
        applyMuteState();
        return result;
    };

    // 5. Virtual Touch Gamepad (auto-shown on touch devices, toggleable via Pad button)
    const MIN_TAP_HOLD_MS = 40;
    const virtualOwnedKeys = new Set();
    const virtualPressTimes = new Map();
    const pendingReleases = new Map();

    function setVirtualKey(key, pressed, el) {
        if (!key) {
            return;
        }
        if (pressed) {
            const pending = pendingReleases.get(key);
            if (pending) {
                clearTimeout(pending);
                pendingReleases.delete(key);
            }
            virtualOwnedKeys.add(key);
            virtualPressTimes.set(key, performance.now());
            Input._currentState[key] = true;
            if (el) {
                el.classList.add("active");
            }
        } else {
            if (el) {
                el.classList.remove("active");
            }
            if (!virtualOwnedKeys.has(key)) {
                return;
            }
            const elapsed = performance.now() - (virtualPressTimes.get(key) || 0);
            const remaining = MIN_TAP_HOLD_MS - elapsed;
            const doRelease = () => {
                pendingReleases.delete(key);
                if (virtualOwnedKeys.has(key)) {
                    virtualOwnedKeys.delete(key);
                    Input._currentState[key] = false;
                }
            };
            if (remaining > 0) {
                if (!pendingReleases.has(key)) {
                    pendingReleases.set(key, setTimeout(doRelease, remaining));
                }
            } else {
                doRelease();
            }
        }
    }

    function clearAllVirtualKeys() {
        for (const timer of pendingReleases.values()) {
            clearTimeout(timer);
        }
        pendingReleases.clear();
        virtualPressTimes.clear();
        for (const key of Array.from(virtualOwnedKeys)) {
            Input._currentState[key] = false;
            virtualOwnedKeys.delete(key);
        }
        for (const el of document.querySelectorAll("#sagan-touch-pad .active")) {
            el.classList.remove("active");
        }
    }

    function stopCanvasBleed(el) {
        if (!el) {
            return;
        }
        const events = [
            "mousedown", "mouseup", "mousemove",
            "pointerdown", "pointermove", "pointerup", "pointercancel",
            "touchstart", "touchmove", "touchend", "touchcancel",
            "click", "contextmenu"
        ];
        for (const evtName of events) {
            el.addEventListener(evtName, e => {
                e.stopPropagation();
                if (evtName === "contextmenu") {
                    e.preventDefault();
                }
            });
        }
    }

    function isTouchPreferred() {
        return !!(
            (window.matchMedia && window.matchMedia("(pointer: coarse)").matches) ||
            "ontouchstart" in window ||
            navigator.maxTouchPoints > 0
        );
    }

    let padVisible = false;
    try {
        const savedPad = window.sessionStorage.getItem(PAD_STORAGE_KEY);
        padVisible = savedPad !== null ? savedPad === "1" : isTouchPreferred();
    } catch (_e) {
        padVisible = isTouchPreferred();
    }

    function applyPadVisibility() {
        const pad = document.getElementById("sagan-touch-pad");
        const padBtn = document.getElementById("sagan-pad-btn");
        if (pad) {
            pad.hidden = !padVisible;
        }
        if (padBtn) {
            padBtn.setAttribute("aria-pressed", padVisible ? "true" : "false");
        }
        if (!padVisible) {
            clearAllVirtualKeys();
        }
    }

    function setupDpad(dpad) {
        if (!dpad) {
            return;
        }
        const buttons = {};
        for (const btn of dpad.querySelectorAll("[data-input]")) {
            buttons[btn.dataset.input] = btn;
        }
        let activePointerId = null;
        let currentDir = null;

        function computeDir(clientX, clientY) {
            const rect = dpad.getBoundingClientRect();
            const cx = rect.left + rect.width / 2;
            const cy = rect.top + rect.height / 2;
            const dx = clientX - cx;
            const dy = clientY - cy;
            const deadzone = Math.min(rect.width, rect.height) * 0.1;
            if (Math.hypot(dx, dy) < deadzone) {
                return null;
            }
            if (Math.abs(dx) > Math.abs(dy)) {
                return dx > 0 ? "right" : "left";
            }
            return dy > 0 ? "down" : "up";
        }

        function updateDir(clientX, clientY) {
            const nextDir = computeDir(clientX, clientY);
            if (nextDir === currentDir) {
                return;
            }
            if (currentDir) {
                setVirtualKey(currentDir, false, buttons[currentDir]);
            }
            currentDir = nextDir;
            if (currentDir) {
                setVirtualKey(currentDir, true, buttons[currentDir]);
            }
        }

        function releaseDpad(e) {
            if (activePointerId !== null && e.pointerId !== activePointerId) {
                return;
            }
            activePointerId = null;
            if (currentDir) {
                setVirtualKey(currentDir, false, buttons[currentDir]);
                currentDir = null;
            }
        }

        dpad.addEventListener("pointerdown", e => {
            e.preventDefault();
            unlockAudio();
            if (activePointerId !== null) {
                return;
            }
            activePointerId = e.pointerId;
            try {
                dpad.setPointerCapture(e.pointerId);
            } catch (_err) {
                // Fallback if capture unavailable
            }
            updateDir(e.clientX, e.clientY);
        });

        dpad.addEventListener("pointermove", e => {
            if (activePointerId !== e.pointerId) {
                return;
            }
            e.preventDefault();
            updateDir(e.clientX, e.clientY);
        });

        dpad.addEventListener("pointerup", releaseDpad);
        dpad.addEventListener("pointercancel", releaseDpad);
        dpad.addEventListener("lostpointercapture", releaseDpad);
    }

    function setupActionButtons(actions) {
        if (!actions) {
            return;
        }
        for (const btn of actions.querySelectorAll("[data-input]")) {
            const action = btn.dataset.input;
            let activePointerId = null;

            function release(e) {
                if (activePointerId !== null && e.pointerId !== activePointerId) {
                    return;
                }
                activePointerId = null;
                setVirtualKey(action, false, btn);
            }

            btn.addEventListener("pointerdown", e => {
                e.preventDefault();
                unlockAudio();
                activePointerId = e.pointerId;
                try {
                    btn.setPointerCapture(e.pointerId);
                } catch (_err) {
                    // Fallback if capture unavailable
                }
                setVirtualKey(action, true, btn);
            });

            btn.addEventListener("pointerup", release);
            btn.addEventListener("pointercancel", release);
            btn.addEventListener("lostpointercapture", release);
        }
    }

    function setupHud() {
        const hud = document.getElementById("sagan-hud");
        const padBtn = document.getElementById("sagan-pad-btn");
        const muteBtn = document.getElementById("sagan-mute-btn");
        const fsBtn = document.getElementById("sagan-fullscreen-btn");
        const dpad = document.getElementById("sagan-dpad");
        const actions = document.getElementById("sagan-actions");

        stopCanvasBleed(hud);
        stopCanvasBleed(dpad);
        stopCanvasBleed(actions);

        if (padBtn) {
            padBtn.addEventListener("click", e => {
                e.preventDefault();
                unlockAudio();
                padVisible = !padVisible;
                try {
                    window.sessionStorage.setItem(PAD_STORAGE_KEY, padVisible ? "1" : "0");
                } catch (_err) {
                    // Ignore storage restrictions
                }
                applyPadVisibility();
                padBtn.blur();
            });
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

        setupDpad(dpad);
        setupActionButtons(actions);

        // Suppress long-press context menu on game canvas
        document.addEventListener("contextmenu", e => {
            if (e.target && e.target.tagName === "CANVAS") {
                e.preventDefault();
            }
        });

        applyMuteState();
        applyPadVisibility();
        updateFullscreenButton();
    }

    document.addEventListener("fullscreenchange", updateFullscreenButton);
    document.addEventListener("webkitfullscreenchange", updateFullscreenButton);
    window.addEventListener("blur", clearAllVirtualKeys);
    document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "hidden") {
            clearAllVirtualKeys();
        }
    });

    window.addEventListener("keydown", e => {
        unlockAudio();
        if (e.keyCode === 77 && !e.ctrlKey && !e.metaKey && !e.altKey) { // M
            e.preventDefault();
            toggleMute();
        }
    });

    for (const evtName of ["pointerdown", "touchstart", "touchend", "click"]) {
        window.addEventListener(evtName, unlockAudio, { passive: true });
    }

    // 6. Transparent network auto-retry for transient mobile/Strato timeouts
    const RETRY_DELAYS = [400, 1000, 2000];

    const _DataManager_loadDataFile = DataManager.loadDataFile;
    DataManager.loadDataFile = function(name, src) {
        if (Utils.isLocal()) {
            return _DataManager_loadDataFile.call(this, name, src);
        }
        const url = "data/" + src;
        window[name] = null;
        const attemptLoad = attempt => {
            const xhr = new XMLHttpRequest();
            xhr.open("GET", url);
            xhr.overrideMimeType("application/json");
            xhr.onload = () => {
                if (xhr.status >= 200 && xhr.status < 400) {
                    DataManager.onXhrLoad(xhr, name, src, url);
                } else if ((xhr.status === 0 || xhr.status >= 500) && attempt < RETRY_DELAYS.length) {
                    setTimeout(() => attemptLoad(attempt + 1), RETRY_DELAYS[attempt]);
                } else {
                    DataManager.onXhrError(name, src, url);
                }
            };
            xhr.onerror = () => {
                if (attempt < RETRY_DELAYS.length) {
                    setTimeout(() => attemptLoad(attempt + 1), RETRY_DELAYS[attempt]);
                } else {
                    DataManager.onXhrError(name, src, url);
                }
            };
            xhr.send();
        };
        attemptLoad(0);
    };

    const _Bitmap_onError = Bitmap.prototype._onError;
    Bitmap.prototype._onError = function() {
        const attempt = this._saganRetryCount || 0;
        if (this._url && attempt < RETRY_DELAYS.length) {
            this._saganRetryCount = attempt + 1;
            setTimeout(() => {
                if (this._loadingState === "loading") {
                    this.retry();
                }
            }, RETRY_DELAYS[attempt]);
            return;
        }
        _Bitmap_onError.call(this);
    };

    const _WebAudio_startFetching = WebAudio.prototype._startFetching;
    WebAudio.prototype._startFetching = function(url) {
        if (typeof fetch !== "function") {
            return _WebAudio_startFetching.call(this, url);
        }
        const options = { credentials: "same-origin" };
        const attemptFetch = attempt => {
            fetch(url, options)
                .then(response => {
                    if (response.status >= 500 && attempt < RETRY_DELAYS.length) {
                        setTimeout(() => attemptFetch(attempt + 1), RETRY_DELAYS[attempt]);
                        return null;
                    }
                    return this._onFetch(response);
                })
                .catch(() => {
                    if (attempt < RETRY_DELAYS.length) {
                        setTimeout(() => attemptFetch(attempt + 1), RETRY_DELAYS[attempt]);
                    } else {
                        this._onError();
                    }
                });
        };
        attemptFetch(0);
    };

    // 7. Use JPEG-optimized Title/GameOver images, single-request database bundle, and warm up starting map
    const IMAGE_URL_OVERRIDES = {
        "img/titles1/Title.png": "img/titles1/Title.jpg",
        "img/system/GameOver.png": "img/system/GameOver.jpg"
    };

    const _ImageManager_loadBitmapFromUrl = ImageManager.loadBitmapFromUrl;
    ImageManager.loadBitmapFromUrl = function(url) {
        const mappedUrl = IMAGE_URL_OVERRIDES[url] || url;
        return _ImageManager_loadBitmapFromUrl.call(this, mappedUrl);
    };

    const _DataManager_loadDatabase = DataManager.loadDatabase;
    DataManager.loadDatabase = function() {
        if (this.isBattleTest() || this.isEventTest() || Utils.isLocal()) {
            return _DataManager_loadDatabase.call(this);
        }
        for (const databaseFile of this._databaseFiles) {
            window[databaseFile.name] = null;
        }
        const url = "data/database_bundle.json";
        const attemptBundle = attempt => {
            const xhr = new XMLHttpRequest();
            xhr.open("GET", url);
            xhr.overrideMimeType("application/json");
            xhr.onload = () => {
                if (xhr.status >= 200 && xhr.status < 400) {
                    try {
                        const bundle = JSON.parse(xhr.responseText);
                        for (const databaseFile of this._databaseFiles) {
                            if (!(databaseFile.name in bundle)) {
                                throw new Error("Missing key in database bundle: " + databaseFile.name);
                            }
                            window[databaseFile.name] = bundle[databaseFile.name];
                            this.onLoad(window[databaseFile.name]);
                        }
                        return;
                    } catch (err) {
                        console.warn("Database bundle parse failed, falling back:", err);
                        _DataManager_loadDatabase.call(this);
                        return;
                    }
                }
                if ((xhr.status === 0 || xhr.status >= 500) && attempt < RETRY_DELAYS.length) {
                    setTimeout(() => attemptBundle(attempt + 1), RETRY_DELAYS[attempt]);
                } else {
                    _DataManager_loadDatabase.call(this);
                }
            };
            xhr.onerror = () => {
                if (attempt < RETRY_DELAYS.length) {
                    setTimeout(() => attemptBundle(attempt + 1), RETRY_DELAYS[attempt]);
                } else {
                    _DataManager_loadDatabase.call(this);
                }
            };
            xhr.send();
        };
        attemptBundle(0);
    };

    let mapWarmupStarted = false;
    const _Scene_Title_start = Scene_Title.prototype.start;
    Scene_Title.prototype.start = function() {
        _Scene_Title_start.call(this);
        if (!mapWarmupStarted && !Utils.isLocal()) {
            mapWarmupStarted = true;
            setTimeout(() => {
                if (typeof fetch === "function") {
                    fetch("data/Map006.json", { credentials: "same-origin" }).catch(() => {});
                }
                for (const ts of ["Dungeon_A1", "Dungeon_A2", "Dungeon_A4", "Dungeon_A5", "Dungeon_B", "Dungeon_C"]) {
                    ImageManager.loadTileset(ts);
                }
            }, 600);
        }
    };

    // 8. Auto-hide mobile touch pad on menus/title/dialogue/ending/puzzles, and hide top HUD when a puzzle picture is open
    let padSuppressedByUi = false;
    let hudSuppressedByPuzzle = false;

    function hasActivePicture() {
        if (typeof $gameScreen === "undefined" || !$gameScreen || !Array.isArray($gameScreen._pictures)) {
            return false;
        }
        return $gameScreen._pictures.some(
            pic => pic && typeof pic.name === "function" && pic.name() !== "" && pic.opacity() > 0
        );
    }

    function updateTouchPadDialogueState() {
        const onMap = typeof Scene_Map !== "undefined" && SceneManager._scene instanceof Scene_Map;
        const messageBusy = typeof $gameMessage !== "undefined" && $gameMessage && $gameMessage.isBusy();
        const pictureActive = hasActivePicture();

        const shouldSuppressPad = !onMap || !!messageBusy || pictureActive;
        if (shouldSuppressPad !== padSuppressedByUi) {
            padSuppressedByUi = shouldSuppressPad;
            const pad = document.getElementById("sagan-touch-pad");
            if (pad) {
                pad.classList.toggle("sagan-pad-dialogue-hidden", shouldSuppressPad);
            }
            if (shouldSuppressPad) {
                clearAllVirtualKeys();
            }
        }

        const shouldSuppressHud = pictureActive;
        if (shouldSuppressHud !== hudSuppressedByPuzzle) {
            hudSuppressedByPuzzle = shouldSuppressHud;
            const hud = document.getElementById("sagan-hud");
            if (hud) {
                hud.classList.toggle("sagan-hud-hidden", shouldSuppressHud);
                hud.setAttribute("aria-hidden", shouldSuppressHud ? "true" : "false");
                if (shouldSuppressHud && document.activeElement && hud.contains(document.activeElement)) {
                    document.activeElement.blur();
                }
            }
        }
    }

    const _Scene_Base_update = Scene_Base.prototype.update;
    Scene_Base.prototype.update = function() {
        _Scene_Base_update.call(this);
        updateTouchPadDialogueState();
    };

    // 9. Remove unneeded Party Status & Gold windows from Scene_Menu and localize remaining UI strings
    Scene_Menu.prototype.create = function() {
        Scene_MenuBase.prototype.create.call(this);
        this.createCommandWindow();
    };

    Scene_Menu.prototype.start = function() {
        Scene_MenuBase.prototype.start.call(this);
    };

    Scene_Menu.prototype.commandWindowRect = function() {
        const ww = Math.max(this.mainCommandWidth(), 280);
        const wh = this.calcWindowHeight(3, true);
        const wx = Math.floor((Graphics.boxWidth - ww) / 2);
        const wy = Math.floor(this.mainAreaTop() + (this.mainAreaHeight() - wh) / 2);
        return new Rectangle(wx, wy, ww, wh);
    };

    Scene_GameEnd.prototype.commandWindowRect = function() {
        const ww = Math.max(this.mainCommandWidth(), 280);
        const wh = this.calcWindowHeight(2, true);
        const wx = Math.floor((Graphics.boxWidth - ww) / 2);
        const wy = Math.floor((Graphics.boxHeight - wh) / 2);
        return new Rectangle(wx, wy, ww, wh);
    };

    Window_Options.prototype.booleanStatusText = function(value) {
        return value ? "PÅ" : "AV";
    };

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", setupHud);
    } else {
        setupHud();
    }
})();
