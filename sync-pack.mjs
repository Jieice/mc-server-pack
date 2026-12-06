import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

/**
 * sync-pack.mjs
 * 扫描本地客户端 mods/ 目录，通过 Modrinth Hash API 自动生成 Packwiz 格式的
 * mods/*.pw.toml + index.toml，实现 Git 自动同步增删 Mod。
 *
 * 用法：
 *   node sync-pack.mjs [mods目录路径]
 * 默认扫描：D:/Game/MC/.minecraft/versions/服务器/mods
 */

const REPO_DIR = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const DEFAULT_MODS_DIR = 'D:/Game/MC/.minecraft/versions/服务器/mods';
const modsSrcDir = process.argv[2] || DEFAULT_MODS_DIR;

function hashFile(filePath, algo) {
  const h = crypto.createHash(algo);
  h.update(fs.readFileSync(filePath));
  return h.digest('hex');
}

function hashBuf(buf, algo) {
  return crypto.createHash(algo).update(buf).digest('hex');
}

function tomlStr(s) {
  return JSON.stringify(String(s));
}

function slugFromFilename(fn) {
  return fn
    .replace(/\.jar$/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

async function lookupModrinthByHashes(hashes) {
  const res = await fetch('https://api.modrinth.com/v2/version_files', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': 'mc-pack-sync/1.0'
    },
    body: JSON.stringify({ hashes, algorithm: 'sha512' })
  });
  if (!res.ok) throw new Error(`Modrinth version_files API error: ${res.status}`);
  return res.json();
}

async function main() {
  if (!fs.existsSync(modsSrcDir)) {
    throw new Error(`Mods directory not found: ${modsSrcDir}`);
  }

  const jarFiles = fs.readdirSync(modsSrcDir).filter(f => f.toLowerCase().endsWith('.jar')).sort();
  console.log(`Scanning ${jarFiles.length} jars in ${modsSrcDir} ...`);

  const fileInfos = jarFiles.map(filename => {
    const full = path.join(modsSrcDir, filename);
    const sha512 = hashFile(full, 'sha512');
    const sha256 = hashFile(full, 'sha256');
    return { filename, full, sha512, sha256 };
  });

  // Batch lookup on Modrinth by sha512
  const lookup = await lookupModrinthByHashes(fileInfos.map(x => x.sha512));

  const pwModsDir = path.join(REPO_DIR, 'mods');
  fs.rmSync(pwModsDir, { recursive: true, force: true });
  fs.mkdirSync(pwModsDir, { recursive: true });

  const indexEntries = [];
  const unmatched = [];

  for (const item of fileInfos) {
    const ver = lookup[item.sha512];
    if (ver) {
      const f = ver.files.find(x => x.hashes?.sha512 === item.sha512) || ver.files.find(x => x.primary) || ver.files[0];
      const slug = slugFromFilename(item.filename);
      const pwRel = `mods/${slug}.pw.toml`;
      const pwAbs = path.join(REPO_DIR, pwRel);
      const pwContent = [
        `name = ${tomlStr(ver.name || item.filename)}`,
        `filename = ${tomlStr(item.filename)}`,
        `side = "both"`,
        ``,
        `[download]`,
        `url = ${tomlStr(f.url)}`,
        `hash-format = "sha512"`,
        `hash = ${tomlStr(f.hashes.sha512)}`,
        ``,
        `[update]`,
        `[update.modrinth]`,
        `mod-id = ${tomlStr(ver.project_id)}`,
        `version = ${tomlStr(ver.id)}`,
        ``
      ].join('\n');
      fs.writeFileSync(pwAbs, pwContent, 'utf8');
      indexEntries.push({
        file: pwRel,
        hash: hashBuf(Buffer.from(pwContent, 'utf8'), 'sha256'),
        metafile: true
      });
    } else {
      // Non-Modrinth local jar: store directly in repo mods/ (warning if large)
      const rel = `mods/${item.filename}`;
      fs.copyFileSync(item.full, path.join(REPO_DIR, rel));
      indexEntries.push({
        file: rel,
        hash: item.sha256,
        metafile: false
      });
      unmatched.push(item.filename);
    }
  }

  // Include preserved servers.dat if present in repo
  const serversDat = path.join(REPO_DIR, 'servers.dat');
  if (fs.existsSync(serversDat)) {
    indexEntries.push({
      file: 'servers.dat',
      hash: hashFile(serversDat, 'sha256'),
      preserve: true
    });
  }

  // Write index.toml
  indexEntries.sort((a, b) => a.file.localeCompare(b.file));
  const indexLines = ['hash-format = "sha256"', ''];
  for (const e of indexEntries) {
    indexLines.push('[[files]]');
    indexLines.push(`file = ${tomlStr(e.file)}`);
    indexLines.push(`hash = ${tomlStr(e.hash)}`);
    if (e.metafile) indexLines.push('metafile = true');
    if (e.preserve) indexLines.push('preserve = true');
    indexLines.push('');
  }
  const indexContent = indexLines.join('\n');
  fs.writeFileSync(path.join(REPO_DIR, 'index.toml'), indexContent, 'utf8');

  // Update pack.toml with current index hash
  const indexHash = hashBuf(Buffer.from(indexContent, 'utf8'), 'sha256');
  const packToml = [
    `name = "1.20.1-Arclight-ServerPack"`,
    `author = "Jieice"`,
    `version = ${tomlStr(new Date().toISOString().slice(0, 16).replace('T', '-').replace(':', ''))}`,
    `pack-format = "packwiz:1.1.0"`,
    ``,
    `[index]`,
    `file = "index.toml"`,
    `hash-format = "sha256"`,
    `hash = ${tomlStr(indexHash)}`,
    ``,
    `[versions]`,
    `forge = "47.4.28"`,
    `minecraft = "1.20.1"`,
    ``
  ].join('\n');
  fs.writeFileSync(path.join(REPO_DIR, 'pack.toml'), packToml, 'utf8');

  console.log(`Generated pack.toml + index.toml with ${indexEntries.length} entries (${jarFiles.length - unmatched.length} via Modrinth CDN, ${unmatched.length} direct).`);
  if (unmatched.length) console.log('Unmatched (stored directly):', unmatched);
}

main().catch(e => { console.error(e); process.exit(1); });
