// Assemble the unpacked zip, copy docs/launchers beside the app, and write SHA-256 checksums.
// Run after `electron-builder --win nsis portable` (it is included in `npm run dist`).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import AdmZip from 'adm-zip';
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
  const guide = fs.readFileSync(path.join(root, 'docs', 'README-1.1.md'), 'utf8')
    .replace('](SHIYU-1.1.md)', '](docs/SHIYU-1.1.md)').replace('](../LICENSE)', '](LICENSE)');
  fs.writeFileSync(path.join(target, 'README.md'), guide, 'utf8');
  fs.mkdirSync(path.join(target, 'docs'), { recursive: true });
  fs.copyFileSync(path.join(root, 'docs', 'SHIYU-1.1.md'), path.join(target, 'docs', 'SHIYU-1.1.md'));
  fs.copyFileSync(path.join(root, 'LICENSE'), path.join(target, 'LICENSE'));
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
for (const dir of [path.join(release, 'docs'), path.join(unpacked, 'docs')]) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'RELEASE_CHECKSUMS.txt'), `${lines.join('\n')}\n`, 'utf8');
}

// Use the project's cross-platform ZIP writer. Never ship profiles created by a prior test run.
const zip = new AdmZip();
function addReleaseFiles(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const rel = path.relative(unpacked, full).replaceAll('\\', '/');
    if (/^(data|profile|\.test-data|wechat-local|resources\/wechat-local)(\/|$)/i.test(rel)) continue;
    if (/(^|\/)(workspace(?:\.backup)?\.json|settings\.json|\.env|.*\.log)$/i.test(rel)) continue;
    if (entry.isDirectory()) addReleaseFiles(full);
    else if (entry.isFile()) zip.addFile(rel, fs.readFileSync(full));
  }
}
addReleaseFiles(unpacked);
const staging = zipPath + '.tmp';
zip.writeZip(staging);
fs.renameSync(staging, zipPath);

const fullLines = [...lines, `${sha256(zipPath)}  ${zipName}`];
for (const dir of [path.join(release, 'docs'), path.join(unpacked, 'docs')]) {
  fs.writeFileSync(path.join(dir, 'RELEASE_CHECKSUMS.txt'), `${fullLines.join('\n')}\n`, 'utf8');
}
fs.writeFileSync(path.join(release, 'RELEASE_CHECKSUMS.txt'), `${fullLines.join('\n')}\n`, 'utf8');
console.log(`已生成 ${zipName}（${(fs.statSync(zipPath).size / 1024 / 1024).toFixed(1)} MB）并更新校验值。`);
