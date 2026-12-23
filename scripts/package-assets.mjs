// Assemble the unpacked zip, copy docs/launchers beside the app, and write SHA-256 checksums.
// Run after `electron-builder --win nsis portable` (it is included in `npm run dist`).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const release = path.join(root, 'release');
const unpacked = path.join(release, 'win-unpacked');
const launcher = '启动拾语-兼容模式.cmd';
if (!fs.existsSync(path.join(unpacked, 'ShiYu.exe'))) {
  throw new Error('请先运行 electron-builder 生成 release/win-unpacked，再执行本脚本。');
}

for (const target of [release, unpacked]) {
  fs.copyFileSync(path.join(root, launcher), path.join(target, launcher));
  fs.copyFileSync(path.join(root, 'README.md'), path.join(target, 'README.md'));
  fs.rmSync(path.join(target, 'docs'), { recursive: true, force: true });
  fs.cpSync(path.join(root, 'docs'), path.join(target, 'docs'), { recursive: true });
  fs.rmSync(path.join(target, 'docs', 'RELEASE_CHECKSUMS.txt'), { force: true });
}

const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const setup = `ShiYu-Setup-${pkg.version}.exe`;
const portable = `ShiYu-Portable-${pkg.version}.exe`;
const blockmap = `${setup}.blockmap`;
const zipName = `ShiYu-win-unpacked-v${pkg.version}.zip`;
const zipPath = path.join(release, zipName);
const existing = [setup, portable, blockmap].filter((name) => fs.existsSync(path.join(release, name)));
if (!existing.includes(setup) || !existing.includes(portable)) {
  throw new Error('没有找到安装版或便携版，请先运行 electron-builder --win nsis portable。');
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}
const lines = existing.map((name) => `${sha256(path.join(release, name))}  ${name}`);
for (const dir of [path.join(root, 'docs'), path.join(release, 'docs'), path.join(unpacked, 'docs')]) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'RELEASE_CHECKSUMS.txt'), `${lines.join('\n')}\n`, 'utf8');
}

fs.rmSync(zipPath, { force: true });
const quote = (value) => `'${value.replace(/'/g, "''")}'`;
execFileSync('powershell.exe', [
  '-NoProfile', '-NonInteractive', '-Command',
  `Compress-Archive -Path ${quote(path.join(unpacked, '*'))} -DestinationPath ${quote(zipPath)} -CompressionLevel Optimal -Force`,
], { stdio: 'inherit' });

const fullLines = [...lines, `${sha256(zipPath)}  ${zipName}`];
for (const dir of [path.join(root, 'docs'), path.join(release, 'docs'), path.join(unpacked, 'docs')]) {
  fs.writeFileSync(path.join(dir, 'RELEASE_CHECKSUMS.txt'), `${fullLines.join('\n')}\n`, 'utf8');
}
fs.writeFileSync(path.join(release, 'RELEASE_CHECKSUMS.txt'), `${fullLines.join('\n')}\n`, 'utf8');
console.log(`已生成 ${zipName}（${(fs.statSync(zipPath).size / 1024 / 1024).toFixed(1)} MB）并更新校验值。`);
