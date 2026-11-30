import { spawn } from "node:child_process";
import { createReadStream } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { createGunzip } from "node:zlib";
import { pipeline } from "node:stream/promises";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
process.loadEnvFile(resolve(root, ".env"));
const backupFile = process.argv[2] ? resolve(process.argv[2]) : "";
if (!backupFile) throw new Error("Usage: npm run db:restore -- <path-to-backup.sql.gz>");
const databaseUrl = new URL(process.env.DATABASE_URL ?? "");
if (databaseUrl.protocol !== "mysql:") throw new Error("DATABASE_URL must use the mysql:// protocol");
const database = decodeURIComponent(databaseUrl.pathname.replace(/^\//, "").split("/")[0] ?? "");
const host = databaseUrl.hostname || "127.0.0.1";
const port = databaseUrl.port || "3306";
const user = decodeURIComponent(databaseUrl.username);
const password = decodeURIComponent(databaseUrl.password);
const prompt = createInterface({ input: stdin, output: stdout });
const answer = await prompt.question(`This will overwrite tables in '${database}'. Type RESTORE ${database} to continue: `);
prompt.close();
if (answer !== `RESTORE ${database}`) throw new Error("Restore cancelled");

const binary = process.env.MARIADB_CLIENT_PATH || (process.platform === "win32" ? "C:\\Program Files\\MariaDB 11.6\\bin\\mariadb.exe" : "mariadb");
const child = spawn(binary, ["--host", host, "--port", port, "--user", user, "--database", database], {
  env: { ...process.env, MYSQL_PWD: password },
  stdio: ["pipe", "inherit", "inherit"],
});
const exit = new Promise((resolveExit, rejectExit) => {
  child.once("error", rejectExit);
  child.once("close", (code) => resolveExit(code ?? 1));
});
await pipeline(createReadStream(backupFile), createGunzip(), child.stdin);
const code = await exit;
if (code !== 0) throw new Error(`mariadb exited with status ${code}`);
console.log(`Restore completed for '${database}'.`);
