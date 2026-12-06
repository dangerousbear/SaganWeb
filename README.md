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

## Auto-Deploy to Strato (GitHub Actions)
Every `git push` to `main` automatically syncs changed files to your Strato webhotel via SFTP using [`.github/workflows/deploy-strato.yml`](.github/workflows/deploy-strato.yml).

### 1. Push this repository to GitHub
Create a new GitHub repository (a **Private** repository is recommended if you don't want personal audio/photos public) and push `main`:

```powershell
git remote add origin https://github.com/<your-username>/SaganWeb.git
git push -u origin main
```

### 2. Prepare Strato
1. In the **Strato Control Panel**, open **Databases and Webspace -> Manage SFTP/SSH access** (or **Security -> SFTP**) and note or create an SFTP user (host: `ssh.strato.de`, port: `22`).
2. Create a dedicated folder in your Strato webspace (for example `/sagan`) and point your domain or subdomain to that folder under **Domains -> Domain Management -> Redirect / Document Root**.
3. Enable **SSL / Force HTTPS** for the domain in the Strato Control Panel (so browser features like fullscreen and IndexedDB saves work reliably without `.htaccess` redirect loops).

### 3. Add GitHub Repository Secrets
In your GitHub repository go to **Settings -> Secrets and variables -> Actions -> New repository secret** and add:

| Secret Name | Required | Example / Value |
|---|---|---|
| `STRATO_SFTP_USER` | Yes | Your Strato SFTP username (e.g. `su123456` or your domain) |
| `STRATO_SFTP_PASSWORD` | Yes | Your Strato SFTP password |
| `STRATO_REMOTE_DIR` | Yes | Target folder on Strato (e.g. `/sagan` or `/` if your SFTP root is already dedicated) |
| `STRATO_SFTP_HOST` | No | Defaults to `ssh.strato.de` |
| `STRATO_SFTP_PORT` | No | Defaults to `22` |

### 4. Incremental & Manual Deploys
- **Automatic**: Pushing changes to `main` (excluding `README.md` and `serve.ps1`) restores git commit timestamps and runs `lftp mirror --reverse --only-newer --delete`, so untouched audio/image files are skipped and only updated files are uploaded.
- **Manual / Full Re-sync**: Open the **Actions** tab on GitHub, select **Deploy SaganWeb to Strato**, and click **Run workflow** (check `force_full_sync` to re-upload every file).

## Deploy to Other Static Hosts
This repository also works with any static hosting provider with no build step:
- **GitHub Pages**: Push to a repository and enable Pages from the root of `main` (`.nojekyll` is already included).
- **Netlify / Cloudflare Pages / Vercel**: Point the publish/output directory to the repository root (`.`) with no build command.
- **itch.io**: Zip the contents of this directory (excluding `.git`) and upload as an HTML5 project.

> Note: Ensure your web server serves `.wasm` with `application/wasm` and `.ogg` with `audio/ogg` (`.htaccess` configures this automatically on Strato Apache; GitHub Pages, Netlify, Cloudflare Pages, and Vercel handle it natively).
