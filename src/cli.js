#!/usr/bin/env node
// Usage:
//   node src/cli.js index  [platform] [username] [timeClass]
//   node src/cli.js verify [platform] [username] [timeClass]
import { fetchPlayer } from "./sources.js";
import { makeRecord, verifyRecord, ensureKeys } from "./proof.js";

const [cmd = "index", platform = "chesscom", username = "magnuscarlsen", timeClass = "blitz"] = process.argv.slice(2);
const data = await fetchPlayer(platform, username, timeClass);
const record = makeRecord(data);
console.log(JSON.stringify(record, null, 2));
if (cmd === "verify") {
  const fresh = await fetchPlayer(platform, username, timeClass);
  const checks = verifyRecord(record, fresh, ensureKeys().publicKeyPem);
  console.log("VERIFY", JSON.stringify(checks));
  process.exit(checks.all ? 0 : 1);
}
