import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const envPath = resolve(projectRoot, ".env");
if (existsSync(envPath)) process.loadEnvFile(envPath);
