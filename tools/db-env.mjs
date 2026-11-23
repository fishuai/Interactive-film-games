import { existsSync, readFileSync } from "node:fs";

const file = new URL("../.env", import.meta.url);
if (existsSync(file)) {
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const match = /^(FMV_(?:DB|ORACLE)_PASSWORD)=(.*)$/.exec(line);
    if (match) process.env[match[1]] ??= match[2].trim();
  }
}
