//=============================================================================
// main.js v1.1.1 (optimized for SaganWeb)
//=============================================================================

function needsVorbisDecoder() {
    try {
        const audio = document.createElement("audio");
        return !(audio && audio.canPlayType('audio/ogg; codecs="vorbis"'));
    } catch (_e) {
        return true;
    }
}

const scriptUrls = ["js/rmmz_bundle.js"];
if (needsVorbisDecoder()) {
    scriptUrls.push("js/libs/vorbisdecoder.js");
}
scriptUrls.push("js/plugins.js");

class Main {
    constructor() {
        this.xhrSucceeded = false;
        this.loadCount = 0;
        this.error = null;
        this.windowLoaded = false;
        this.started = false;
    }

    run() {
        this.showLoadingSpinner();
        this.testXhr();
        this.loadMainScripts();
    }

    showLoadingSpinner() {
        const loadingSpinner = document.createElement("div");
        const loadingSpinnerImage = document.createElement("div");
        loadingSpinner.id = "loadingSpinner";
        loadingSpinnerImage.id = "loadingSpinnerImage";
        loadingSpinner.appendChild(loadingSpinnerImage);
        document.body.appendChild(loadingSpinner);
    }

    eraseLoadingSpinner() {
        const loadingSpinner = document.getElementById("loadingSpinner");
        if (loadingSpinner) {
            document.body.removeChild(loadingSpinner);
        }
    }

    testXhr() {
        const proto = window.location.protocol;
        if (proto === "http:" || proto === "https:") {
            this.xhrSucceeded = true;
            return;
        }
        const xhr = new XMLHttpRequest();
        xhr.open("GET", document.currentScript.src);
        xhr.onload = () => (this.xhrSucceeded = true);
        xhr.send();
    }

    appendScript(url, retries) {
        const script = document.createElement("script");
        script.type = "text/javascript";
        script.src = url;
        script.async = false;
        script.defer = true;
        script.onload = this.onScriptLoad.bind(this);
        script.onerror = this.onScriptError.bind(this);
        script._url = url;
        script._retries = retries || 0;
        document.body.appendChild(script);
    }

    loadMainScripts() {
        for (const url of scriptUrls) {
            this.appendScript(url, 0);
        }
        this.numScripts = scriptUrls.length;
        window.addEventListener("load", this.onWindowLoad.bind(this));
        window.addEventListener("error", this.onWindowError.bind(this));
    }

    onScriptLoad() {
        if (++this.loadCount === this.numScripts) {
            PluginManager.setup($plugins);
            this.tryStartGame();
        }
    }

    onScriptError(e) {
        const target = e.target;
        const retries = target._retries || 0;
        if (retries < 2) {
            const url = target._url;
            if (target.parentNode) {
                target.parentNode.removeChild(target);
            }
            setTimeout(() => this.appendScript(url, retries + 1), 600);
            return;
        }
        this.printError("Failed to load", target._url);
    }

    printError(name, message) {
        this.eraseLoadingSpinner();
        if (!document.getElementById("errorPrinter")) {
            const errorPrinter = document.createElement("div");
            errorPrinter.id = "errorPrinter";
            errorPrinter.innerHTML = this.makeErrorHtml(name, message);
            document.body.appendChild(errorPrinter);
        }
    }

    makeErrorHtml(name, message) {
        const nameDiv = document.createElement("div");
        const messageDiv = document.createElement("div");
        nameDiv.id = "errorName";
        messageDiv.id = "errorMessage";
        nameDiv.innerHTML = name;
        messageDiv.innerHTML = message;
        return nameDiv.outerHTML + messageDiv.outerHTML;
    }

    onWindowLoad() {
        this.windowLoaded = true;
        this.tryStartGame();
    }

    tryStartGame() {
        if (this.started || !this.windowLoaded || this.loadCount < this.numScripts) {
            return;
        }
        if (!this.xhrSucceeded) {
            const message = "Your browser does not allow to read local files.";
            this.printError("Error", message);
        } else if (this.isPathRandomized()) {
            const message = "Please move the Game.app to a different folder.";
            this.printError("Error", message);
        } else if (this.error) {
            this.printError(this.error.name, this.error.message);
        } else {
            this.started = true;
            this.eraseLoadingSpinner();
            SceneManager.run(Scene_Boot);
        }
    }

    onWindowError(event) {
        if (!this.error) {
            this.error = event.error;
        }
    }

    isPathRandomized() {
        // [Note] We cannot save the game properly when Gatekeeper Path
        //   Randomization is in effect.
        return (
            Utils.isNwjs() &&
            process.mainModule.filename.startsWith("/private/var")
        );
    }
}

const main = new Main();
main.run();

//-----------------------------------------------------------------------------
