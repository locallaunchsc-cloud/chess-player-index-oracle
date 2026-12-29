import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fetchPlayer } from "./sources.js";
import { makeRecord, verifyRecord, ensureKeys, readLog } from "./proof.js";
import { WATCHLIST, FEED_PLATFORM, FEED_TIME_CLASS, buildFeed } from "./feed.js";

const port = process.env.PORT || 3000;
const page = fs.readFileSync(path.join(import.meta.dirname, "..", "public", "index.html"), "utf8");
const paperJs = fs.readFileSync(path.join(import.meta.dirname, "paper.js"), "utf8");
const cache = new Map();

async function playerRecord(platform, username, timeClass) {
  const key = `${platform}:${username}:${timeClass}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 5 * 60000) return hit.record;
  const data = await fetchPlayer(platform, username, timeClass);
  const record = makeRecord(data);
  cache.set(key, { at: Date.now(), record, data });
  return record;
}

const json = (res, code, obj) => {
  res.writeHead(code, { "Content-Type": "application/json" });
  res.end(JSON.stringify(obj, null, 2));
};

http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  try {
    if (url.pathname === "/") {
      res.writeHead(200, { "Content-Type": "text/html" });
      return res.end(page);
    }
    if (url.pathname === "/paper.js") {
      // Shared paper-trading math, imported by the page as a module.
      res.writeHead(200, { "Content-Type": "text/javascript" });
      return res.end(paperJs);
    }
    if (url.pathname === "/api/index") {
      const platform = url.searchParams.get("platform") || "chesscom";
      const username = url.searchParams.get("username") || "magnuscarlsen";
      const timeClass = url.searchParams.get("timeClass") || "blitz";
      return json(res, 200, await playerRecord(platform, username, timeClass));
    }
    if (url.pathname === "/api/verify") {
      const platform = url.searchParams.get("platform") || "chesscom";
      const username = url.searchParams.get("username") || "magnuscarlsen";
      const timeClass = url.searchParams.get("timeClass") || "blitz";
      const record = await playerRecord(platform, username, timeClass);
      const data = await fetchPlayer(platform, username, timeClass);
      const { publicKeyPem } = ensureKeys();
      return json(res, 200, { record, checks: verifyRecord(record, data, publicKeyPem) });
    }
    if (url.pathname === "/api/feed") {
      // Signed percolator-format updates for the watchlist. Records are
      // cached 5 minutes per player (playerRecord), so polling the feed
      // does not hammer Chess.com or spam the append-only log.
      const records = [], errors = [];
      for (const { username } of WATCHLIST) {
        try { records.push(await playerRecord(FEED_PLATFORM, username, FEED_TIME_CLASS)); }
        catch (e) { errors.push({ username, error: String(e.message || e) }); }
      }
      return json(res, errors.length && !records.length ? 502 : 200, buildFeed(records, errors));
    }
    if (url.pathname === "/api/log") return json(res, 200, readLog().slice(-50));
    if (url.pathname === "/api/pubkey") {
      res.writeHead(200, { "Content-Type": "text/plain" });
      return res.end(ensureKeys().publicKeyPem);
    }
    json(res, 404, { error: "not found" });
  } catch (e) {
    json(res, 502, { error: String(e.message || e) });
  }
}).listen(port, () => console.log(`Chess Player Index Oracle on http://localhost:${port}`));
