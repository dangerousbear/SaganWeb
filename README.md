# Sagan (Web Port)

Web-ready static port of **Sagan**, a puzzle adventure with real voice acting originally built in RPG Maker MZ (`C:\Users\Björn\OneDrive - RaySearch Laboratories AB\Documents\RMMZ\Test`).

## Controls
- **Move**: Arrow keys, `W`/`A`/`S`/`D`, or click/tap on the map
- **Interact / Confirm / Advance Dialogue**: `Enter`, `Space`, `Z`, or click/tap
- **Cancel / Menu**: `Esc`, `X`, or right-click / two-finger tap
- **Mute / Unmute Audio**: `M` key or the top-right **Mute (M)** button
- **Fullscreen**: `F4` or the top-right **Fullscreen** button

## Run Locally
RPG Maker MZ loads `data/*.json` via `XMLHttpRequest`, so the game must be served over HTTP (not opened directly via `file://`).

Using the included zero-dependency PowerShell server:

```powershell
powershell -ExecutionPolicy Bypass -File .\serve.ps1
```

Then open `http://localhost:8080/` in your browser. You can pass `-Port 3000` to use a different port.

## Deploy to a Static Host
This repository is ready for any static hosting provider with no build step:
- **GitHub Pages**: Push to a repository and enable Pages from the root of `main` (`.nojekyll` is already included).
- **Netlify / Cloudflare Pages / Vercel**: Point the publish/output directory to the repository root (`.`) with no build command.
- **itch.io**: Zip the contents of this directory (excluding `.git`) and upload as an HTML5 project.

> Note: Ensure your web server serves `.wasm` with `application/wasm` and `.ogg` with `audio/ogg` (standard on GitHub Pages, Netlify, Cloudflare Pages, and Vercel).
