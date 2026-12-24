// Run on macOS after `electron-builder --mac --universal`.
// Writes SHA-256 checksums for the DMG and ZIP without touching Windows artifacts.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const release = path.join(root, 'release');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const prefix = `ShiYu-${pkg.version}-universal.`;
const files = fs.existsSync(release)
  ? fs.readdirSync(release).filter((name) => name.startsWith(prefix) && /\.(dmg|zip)$/i.test(name)).sort()
  : [];
if (!files.includes(prefix + 'dmg') || !files.includes(prefix + 'zip')) {
  throw new Error('没有找到 macOS 的 .dmg。请先在 macOS 上运行 npm run dist:mac。');
}

const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const lines = files.map((name) => `${sha256(path.join(release, name))}  ${name}`);
const text = `${lines.join('\n')}\n`;
for (const dir of [path.join(root, 'docs'), path.join(release, 'docs'), release]) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'RELEASE_CHECKSUMS-mac.txt'), text, 'utf8');
}
console.log(`macOS 安装包校验值：\n${text}`);
console.log('已写入 docs/RELEASE_CHECKSUMS-mac.txt 与 release/RELEASE_CHECKSUMS-mac.txt');
