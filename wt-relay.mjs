import { WebSocketServer } from "ws";
import { chromium } from "playwright-core";
const ALLOWED = /(^|\.)roblox\.com$/;
let browserPromise = null;
async function getBrowser() {
  if (!browserPromise) {
    browserPromise = chromium.launch({ channel: "chrome", headless: false }).catch((err) => { browserPromise = null; throw err; });
  }
  return browserPromise;
}
async function session(ws, first) {
  const send = (data) => { if (ws.readyState === 1) ws.send(data); };
  const sendJson = (obj) => send(JSON.stringify(obj));
  let context = null, page = null, open = true;
  const finish = async (info = {}) => {
    if (!open) return;
    open = false;
    sendJson({ type: "closed", closeCode: info.closeCode ?? 0, reason: info.reason ?? "" });
    try { await page?.close(); } catch {}
    try { await context?.close(); } catch {}
    try { ws.close(); } catch {}
  };
  try {
    const req = JSON.parse(first);
    const target = new URL(req.url);
    if (target.protocol !== "https:" || !ALLOWED.test(target.hostname)) throw new Error("target not allowed");
    console.log("[wt-ws] connecting to:", target.host);
    const browser = await getBrowser();
    context = await browser.newContext();
    page = await context.newPage();
    page.on("console", (m) => console.log("[chrome]", m.text()));
    const port = process.env.PORT || 8080;
    await page.route(`http://localhost:${port}/_wt`, (r) => r.fulfill({ status: 200, headers: { "Content-Type": "text/html", "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "require-corp" }, body: "<!doctype html>" }));
    await page.goto(`http://localhost:${port}/_wt`);
    await page.exposeFunction("__wtToNode", (b64) => { if (open) send(Buffer.from(b64, "base64")); });
    await page.exposeFunction("__wtClosed", (closeCode, reason) => finish({ closeCode, reason }));
    const maxDatagramSize = await page.evaluate(async ({ url, pins }) => {
      const parsedPins = (pins || []).map((p) => {
        const bin = atob(p.value);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return { algorithm: p.algorithm || "sha-256", value: bytes };
      });
      const wt = new WebTransport(url, parsedPins.length ? { serverCertificateHashes: parsedPins } : {});
      await wt.ready;
      const sendFrame = (kind, id, payload) => {
        const out = new Uint8Array(5 + (payload ? payload.byteLength : 0));
        out[0] = kind;
        new DataView(out.buffer).setUint32(1, id);
        if (payload) out.set(payload, 5);
        let bin = "";
        for (let i = 0; i < out.length; i++) bin += String.fromCharCode(out[i]);
        window.__wtToNode(btoa(bin));
      };
      wt.closed.then((info) => window.__wtClosed(info?.closeCode || 0, info?.reason || ""), (err) => window.__wtClosed(0, String(err?.message || err)));
      (async () => { const r = wt.datagrams.readable.getReader(); for (;;) { const { value, done } = await r.read(); if (done) break; sendFrame(1, 0, value); } })().catch(() => {});
      (async () => { const streams = wt.incomingUnidirectionalStreams.getReader(); let next = 1; for (;;) { const { value: stream, done } = await streams.read(); if (done) break; const id = next++; sendFrame(2, id); (async () => { const r = stream.getReader(); try { for (;;) { const { value, done } = await r.read(); if (done) break; sendFrame(3, id, value); } sendFrame(4, id); } catch { sendFrame(5, id); } })(); } })().catch(() => {});
      window.__dgramWriter = wt.datagrams.writable.getWriter();
      window.__outStreams = new Map();
      window.__wtFromNode = async (b64) => {
        const bin = atob(b64); const buf = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
        if (buf.length < 5) return; const kind = buf[0], id = new DataView(buf.buffer).getUint32(1), payload = buf.slice(5);
        if (kind === 1) window.__dgramWriter.write(payload).catch(() => {});
        else if (kind === 2) window.__outStreams.set(id, wt.createUnidirectionalStream().then((w) => w.getWriter()));
        else { const chain = window.__outStreams.get(id); if (!chain) return; if (kind === 3) window.__outStreams.set(id, chain.then(async (w) => { await w.write(payload); return w; })); else if (kind === 4) { chain.then((w) => w.close()).catch(() => {}); window.__outStreams.delete(id); } else if (kind === 5) { chain.then((w) => w.abort()).catch(() => {}); window.__outStreams.delete(id); } }
      };
      return wt.datagrams?.maxDatagramSize || 1200;
    }, { url: target.href, pins: req.pins || [] });
    console.log("[wt-ws] SUCCESS relaying to", target.host);
    sendJson({ type: "ready", maxDatagramSize });
    ws.on("message", (data, isBinary) => {
      if (!isBinary) { try { const m = JSON.parse(data.toString()); if (m.type === "close") finish(m); } catch {} return; }
      if (open && page) { const b64 = Buffer.from(data).toString("base64"); page.evaluate((b) => window.__wtFromNode?.(b), b64).catch(() => {}); }
    });
    ws.on("close", () => finish({ closeCode: 0, reason: "socket closed" }));
  } catch (e) {
    console.warn("[wt-ws] upstream failed:", e?.message || e);
    sendJson({ type: "error", message: String(e?.message || e) });
    await finish({ closeCode: 0, reason: String(e?.message || e) });
  }
}
export function createWtWs() {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 * 1024 });
  wss.on("connection", (ws) => { ws.once("message", (data) => session(ws, data.toString()).catch((e) => console.warn("[wt-ws]", e?.message || e))); });
  return (req, socket, head) => wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
}
process.on("unhandledRejection", (e) => console.warn("[wt-ws] unhandled:", e?.message || e));
