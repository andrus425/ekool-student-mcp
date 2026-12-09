import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
export const dataDir = process.env.EKOOL_MCP_DATA_DIR || join(process.env.LOCALAPPDATA || process.env.HOME, 'eKoolStudentMCP');
mkdirSync(dataDir, { recursive: true });
const file = join(dataDir, 'connection.json');
let settings;
try { settings = JSON.parse(readFileSync(file, 'utf8')); }
catch (e) {
  if (e.code !== 'ENOENT') throw e;
  settings = { port: 18765, token: randomBytes(32).toString('hex') };
  writeFileSync(file, JSON.stringify(settings), { flag: 'wx', mode: 0o600 });
}
export default settings;
