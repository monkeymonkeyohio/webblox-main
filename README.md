Original credit to ytsodacan (sillyprootsoda) i just got it working again with full proxy of the raw udip files or whatever u call it

everything is fully proxied guys use cloudflare worker and if u cant figure out use ai or something
---
# WebBlox Self-Hosted Proxy Guide (Windows + Tailscale + Cloudflare + PM2)

A streamlined guide for running a fully proxied, multi-user Roblox browser client (`WebClientApp`) on Windows that works on locked-down devices and restricted networks.

---

## What to prepare and stuff
1. **Frontend / Edge (`Cloudflare Workers`)**: Provides a clean `.workers.dev` HTTPS domain and forwards all HTTP and WebSocket traffic to your Tailscale Funnel URL.
2. **Tunnel (`Tailscale Funnel`)**: Exposes local port `8081` to the public internet over HTTPS without port forwarding or a static IP.
3. **Backend Server (`Node.js` + `PM2`)**: Serves the WebAssembly engine files (`/player/`), proxies `*.roblox.com` API calls (`/wisp/`), and relays live gameplay packets (`/wt-ws/`).
4. **WebTransport Bridge (`Playwright` + `Chrome`)**: Launches isolated Chrome contexts on your host PC to handle Roblox's `*.qdmux.roblox.com` QUIC/WebTransport connections cleanly.

---

## system and whatever
* **Windows 10/11** with **Google Chrome** installed
* **Node.js (LTS)** (`winget install -e --id OpenJS.NodeJS.LTS`)
* **Tailscale** installed, logged in, and Funnel enabled on your tailnet
* **Free Cloudflare Account** (no credit card required)

---

## Step 1: Install stuff
1. Clone your repository and enter the folder in **PowerShell** (or just download zip):
   ```powershell
   git clone <your-repo-url>
   cd <your-repo-folder>
   ```
2. Install the Node dependencies (including `playwright-core`) and download the latest Roblox WebClient engine files into `vendor/`:
   ```powershell
   npm install
   node scripts/fetch-vendor.mjs
   ```

---

## Step 2: Start Tailscale Funnel
Expose port `8081` publicly via Tailscale Funnel:

```powershell
tailscale funnel --bg 8081
tailscale funnel status
```

Copy your permanent `.ts.net` URL (e.g., `https://<your-pc>.<your-tailnet>.ts.net`).

---

## Step 3: Deploy the Cloudflare Worker
1. Navigate to the `cloudflare` folder, set `ORIGIN` to your Tailscale URL, and deploy:
   ```powershell
   cd cloudflare
   (Get-Content wrangler.toml) -replace 'https://your-webblox-server\.example\.com', ('https://' + '<your-pc>.<your-tailnet>.ts.net') | Set-Content wrangler.toml
   npx wrangler deploy
   ```
2. Sign in to Cloudflare when prompted and select the **Free ($0/month)** plan.
3. Your public client is now accessible at `https://webblox.<your-subdomain>.workers.dev/player/`.

---

## Step 4: Run Permanently in the Background (`PM2 Windows Service`) Skip if ya want
Open **PowerShell as Administrator** so the server stays running after closing all terminal windows and restarts automatically on crash or reboot:

```powershell
npm install -g pm2 pm2-windows-service
pm2-service-install -n PM2
cd <path-to-your-repo-folder>
\$env:PORT=8081; pm2 start server.mjs --name webblox
pm2 save
```

---

## Maintenance & Troubleshooting

| **Task** | **Command** |
|---|---|
| **Update Roblox Engine** (when Roblox pushes a new version) | `node scripts/fetch-vendor.mjs` followed by `pm2 restart webblox` |
| **Check Server Status** | `pm2 status` |
| **View Live Logs** | `pm2 logs webblox` |
| **Restart Server** | `pm2 restart webblox` |
| **Stop Server** | `pm2 stop webblox` |

### Important Operational Notes
* **Bridge Chrome Window**: When a player joins a game, a Chrome window will appear on the Windows host taskbar. Minimize it, **do not close it**, or active game sessions will disconnect.
* **Keep Host Awake**: Set Windows Power & Sleep settings to **Never** sleep while plugged in so your friends can connect anytime.
* **First-Load Caching**: The first load downloads ~100 MB (`WebClient.wasm`) through your upload connection and Tailscale Funnel (~5–15 Worker requests). Subsequent loads use the browser's Service Worker cache and launch in seconds.

