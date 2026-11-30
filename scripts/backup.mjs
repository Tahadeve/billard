import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createGzip } from "node:zlib";
import { pipeline } from "node:stream/promises";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
process.loadEnvFile(resolve(root, ".env"));
const databaseUrl = new URL(process.env.DATABASE_URL ?? "");
if (databaseUrl.protocol !== "mysql:") throw new Error("DATABASE_URL must use the mysql:// protocol");

const database = decodeURIComponent(databaseUrl.pathname.replace(/^\//, "").split("/")[0] ?? "");
if (!database) throw new Error("DATABASE_URL must include a database name");
const host = databaseUrl.hostname || "127.0.0.1";
const port = databaseUrl.port || "3306";
const user = decodeURIComponent(databaseUrl.username);
const password = decodeURIComponent(databaseUrl.password);
const binary = process.env.MARIADB_DUMP_PATH || (process.platform === "win32" ? "C:\\Program Files\\MariaDB 11.6\\bin\\mariadb-dump.exe" : "mariadb-dump");
const backupDir = resolve(process.env.BACKUP_DIR || join(root, "backups"));
await mkdir(backupDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const backupFile = join(backupDir, `billiard_manager_${stamp}.sql.gz`);
const child = spawn(binary, ["--host", host, "--port", port, "--user", user, "--single-transaction", "--routines", "--triggers", "--hex-blob", "--databases", database], {
  env: { ...process.env, MYSQL_PWD: password },
  stdio: ["ignore", "pipe", "inherit"],
});
const exit = new Promise((resolveExit, rejectExit) => {
  child.once("error", rejectExit);
  child.once("close", (code) => resolveExit(code ?? 1));
});
try {
  await pipeline(child.stdout, createGzip({ level: 9 }), createWriteStream(backupFile, { flags: "wx" }));
  const code = await exit;
  if (code !== 0) throw new Error(`mariadb-dump exited with status ${code}`);
  console.log(`Backup created: ${backupFile}`);
} catch (error) {
  child.kill();
  await rm(backupFile, { force: true });
  throw error;
}
