import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { execFileSync } from 'child_process';

/**
 * sync-pack.mjs
 * 扫描本地客户端版本目录（mods/、shaderpacks/、resourcepacks/、servers.dat、options.txt），
 * 1) 生成 Packwiz 格式（pack.toml / index.toml / mods/*.pw.toml）兼容 PCL2/HMCL
 * 2) 生成专属启动器清单 launcher-manifest.json（支持 Mod + 光影 + 资源包 + 配置强制同步）
 * 3) Modrinth 未命中的大文件（如私人光影/资源包/Forge运行库）自动上传到 GitHub Release `pack-assets`
 *
 * 用法：
 *   node sync-pack.mjs [版本目录路径]
 * 默认扫描：D:/Game/MC/.minecraft/versions/服务器
 */

const REPO_DIR = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const DEFAULT_VER_DIR = 'D:/Game/MC/.minecraft/versions/服务器';
const FORGE_RT_ZIP = 'C:/Users/Jieic/WorkBuddy/2026-12-06-19-52-20/forge-1.20.1-47.4.28-runtime.zip';
const JAVA_RT_ZIP = path.resolve(REPO_DIR, '../mc-instance-sync/deploy/StarCubeSync/runtime/java17-windows-x64.zip');
const GH_EXE = 'C:/Program Files/GitHub CLI/gh.exe';
const GH_REPO = 'Jieice/mc-server-pack';
const RELEASE_TAG = 'pack-assets';

const verDir = process.argv[2] || DEFAULT_VER_DIR;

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
    .replace(/\.(jar|zip)$/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

function safeAssetName(sha256, filename) {
  const ext = path.extname(filename).toLowerCase() || '.bin';
  const base = path.basename(filename, path.extname(filename))
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48) || 'asset';
  return `${sha256.slice(0, 8)}-${base}${ext}`;
}

function releaseUrls(assetName) {
  const raw = `https://github.com/${GH_REPO}/releases/download/${RELEASE_TAG}/${encodeURIComponent(assetName)}`;
  return [
    `https://gh-proxy.org/${raw}`,
    `https://ghfast.top/${raw}`,
    raw,
  ];
}

function repoFileUrls(relPath) {
  const enc = relPath.split('/').map(encodeURIComponent).join('/');
  return [
    `https://cdn.jsdelivr.net/gh/${GH_REPO}@main/${enc}`,
    `https://raw.githubusercontent.com/${GH_REPO}/main/${enc}`,
  ];
}

async function lookupModrinthByHashes(hashes) {
  if (!hashes.length) return {};
  const res = await fetch('https://api.modrinth.com/v2/version_files', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': 'mc-pack-sync/2.0'
    },
    body: JSON.stringify({ hashes, algorithm: 'sha512' })
  });
  if (!res.ok) throw new Error(`Modrinth version_files API error: ${res.status}`);
  return res.json();
}

function ensureReleaseAndListAssets() {
  try {
    const out = execFileSync(GH_EXE, ['release', 'view', RELEASE_TAG, '--repo', GH_REPO, '--json', 'assets'], { encoding: 'utf8' });
    const parsed = JSON.parse(out);
    return new Set((parsed.assets || []).map(a => a.name));
  } catch {
    console.log(`Creating GitHub release ${RELEASE_TAG} on ${GH_REPO}...`);
    execFileSync(GH_EXE, [
      'release', 'create', RELEASE_TAG,
      '--repo', GH_REPO,
      '--title', 'Pack Assets (Shaders / ResourcePacks / Forge Runtime)',
      '--notes', 'Auto-managed assets for the 1.20.1 Arclight launcher.'
    ], { stdio: 'inherit' });
    return new Set();
  }
}

function uploadReleaseAsset(localFile, assetName, existingAssets) {
  if (existingAssets.has(assetName)) {
    console.log(`  [release] already uploaded: ${assetName}`);
    return;
  }
  const tmpDir = path.join(REPO_DIR, '.tmp_upload');
  fs.mkdirSync(tmpDir, { recursive: true });
  const staged = path.join(tmpDir, assetName);
  fs.copyFileSync(localFile, staged);
  try {
    console.log(`  [release] uploading ${assetName} (${(fs.statSync(staged).size / 1024 / 1024).toFixed(2)} MB)...`);
    execFileSync(GH_EXE, ['release', 'upload', RELEASE_TAG, staged, '--repo', GH_REPO, '--clobber'], { stdio: 'inherit' });
    existingAssets.add(assetName);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function scanCategory(dir, exts) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter(f => exts.some(ext => f.toLowerCase().endsWith(ext)))
    .sort()
    .map(filename => {
      const full = path.join(dir, filename);
      const st = fs.statSync(full);
      return {
        filename,
        full,
        size: st.size,
        sha512: hashFile(full, 'sha512'),
        sha256: hashFile(full, 'sha256'),
      };
    });
}

async function main() {
  if (!fs.existsSync(verDir)) {
    throw new Error(`Version directory not found: ${verDir}`);
  }

  const mods = scanCategory(path.join(verDir, 'mods'), ['.jar']);
  const shaders = scanCategory(path.join(verDir, 'shaderpacks'), ['.zip']);
  const rpacks = scanCategory(path.join(verDir, 'resourcepacks'), ['.zip']);
  console.log(`Scanned: ${mods.length} mods, ${shaders.length} shaderpacks, ${rpacks.length} resourcepacks`);

  const allItems = [...mods, ...shaders, ...rpacks];
  const lookup = await lookupModrinthByHashes(allItems.map(x => x.sha512));
  const existingAssets = ensureReleaseAndListAssets();

  // 1) Update Packwiz mods/*.pw.toml + index.toml + pack.toml (kept for PCL2/HMCL compatibility)
  const pwModsDir = path.join(REPO_DIR, 'mods');
  fs.rmSync(pwModsDir, { recursive: true, force: true });
  fs.mkdirSync(pwModsDir, { recursive: true });

  const indexEntries = [];
  const manifestFiles = [];

  for (const [cat, items] of [['mods', mods], ['shaderpacks', shaders], ['resourcepacks', rpacks]]) {
    for (const item of items) {
      const ver = lookup[item.sha512];
      let urls = [];
      let displayName = item.filename;

      if (ver) {
        const f = ver.files.find(x => x.hashes?.sha512 === item.sha512) || ver.files.find(x => x.primary) || ver.files[0];
        urls.push(f.url);
        displayName = ver.name || item.filename;

        if (cat === 'mods') {
          const slug = slugFromFilename(item.filename);
          const pwRel = `mods/${slug}.pw.toml`;
          const pwContent = [
            `name = ${tomlStr(displayName)}`,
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
          fs.writeFileSync(path.join(REPO_DIR, pwRel), pwContent, 'utf8');
          indexEntries.push({
            file: pwRel,
            hash: hashBuf(Buffer.from(pwContent, 'utf8'), 'sha256'),
            metafile: true
          });
        }
      } else {
        const assetName = safeAssetName(item.sha256, item.filename);
        uploadReleaseAsset(item.full, assetName, existingAssets);
        urls = releaseUrls(assetName);

        if (cat === 'mods') {
          const slug = slugFromFilename(item.filename);
          const pwRel = `mods/${slug}.pw.toml`;
          const pwContent = [
            `name = ${tomlStr(item.filename)}`,
            `filename = ${tomlStr(item.filename)}`,
            `side = "both"`,
            ``,
            `[download]`,
            `url = ${tomlStr(urls[urls.length - 1])}`,
            `hash-format = "sha256"`,
            `hash = ${tomlStr(item.sha256)}`,
            ``
          ].join('\n');
          fs.writeFileSync(path.join(REPO_DIR, pwRel), pwContent, 'utf8');
          indexEntries.push({
            file: pwRel,
            hash: hashBuf(Buffer.from(pwContent, 'utf8'), 'sha256'),
            metafile: true
          });
        }
      }

      manifestFiles.push({
        path: `${cat}/${item.filename}`,
        category: cat,
        name: displayName,
        size: item.size,
        sha256: item.sha256,
        preserve: false,
        urls
      });
    }
  }

  // Preserved config files (servers.dat, options.txt)
  for (const cfgName of ['servers.dat', 'options.txt', 'config/ryoamiclights.toml']) {
    const src = path.join(verDir, cfgName);
    const dst = path.join(REPO_DIR, cfgName);
    if (fs.existsSync(src)) {
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      if (cfgName === 'options.txt') {
        // Normalize LF so GitHub/jsDelivr serves exact identical bytes for SHA256 verification
        const norm = fs.readFileSync(src, 'utf8').replace(/\r\n/g, '\n');
        fs.writeFileSync(dst, norm, 'utf8');
      } else {
        fs.copyFileSync(src, dst);
      }
    }
    if (fs.existsSync(dst)) {
      const sha256 = hashFile(dst, 'sha256');
      const size = fs.statSync(dst).size;
      if (cfgName !== 'options.txt') {
        indexEntries.push({ file: cfgName, hash: sha256, preserve: true });
      }
      manifestFiles.push({
        path: cfgName,
        category: 'config',
        name: cfgName,
        size,
        sha256,
        preserve: true,
        urls: repoFileUrls(cfgName)
      });
    }
  }

  // Forge 1.20.1 runtime bundle (for clean machines)
  let forgeRuntime = null;
  if (fs.existsSync(FORGE_RT_ZIP)) {
    const rtSha256 = hashFile(FORGE_RT_ZIP, 'sha256');
    const rtSize = fs.statSync(FORGE_RT_ZIP).size;
    const rtAsset = safeAssetName(rtSha256, 'forge-1.20.1-47.4.28-runtime.zip');
    uploadReleaseAsset(FORGE_RT_ZIP, rtAsset, existingAssets);
    forgeRuntime = {
      sha256: rtSha256,
      size: rtSize,
      urls: releaseUrls(rtAsset)
    };
  }

  const javaSha256 = hashFile(JAVA_RT_ZIP, 'sha256');
  const javaAsset = safeAssetName(javaSha256, 'java17-windows-x64.zip');
  uploadReleaseAsset(JAVA_RT_ZIP, javaAsset, existingAssets);
  const javaRuntime = {
    sha256: javaSha256,
    size: fs.statSync(JAVA_RT_ZIP).size,
    urls: releaseUrls(javaAsset)
  };

  // Write Packwiz index.toml & pack.toml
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

  const nowTag = new Date().toISOString().slice(0, 16).replace('T', '-').replace(':', '');
  const indexHash = hashBuf(Buffer.from(indexContent, 'utf8'), 'sha256');
  const packToml = [
    `name = "1.20.1-Arclight-ServerPack"`,
    `author = "Jieice"`,
    `version = ${tomlStr(nowTag)}`,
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

  // Preserve custom announcement if already edited in launcher-manifest.json
  let prevAnnounce = [
    '欢迎来到 Arclight 1.20.1 联机服！',
    '• 双世界体验：原版建筑主世界（不刷模组怪）+ 模组冒险世界（时钟菜单一键传送）',
    '• 核心玩法：机械动力 / 航空学飞船 / 卓越前线枪械 / Alex生物 / 假面骑士&奥特曼 / 麻将 / 开车 / 跳舞 / 搬东西 / 骑队友',
    '• 特色小游戏：CF僵尸猎场（倒地救援+复活币）、打网球、连锁挖矿、正盗版皮肤（/skin set <正版ID>）',
    '• 光影提示：已自动内置 9 款精选光影，进游戏按 K 或在视频设置里一键切换。'
  ].join('\n');
  const manifestPath = path.join(REPO_DIR, 'launcher-manifest.json');
  if (fs.existsSync(manifestPath)) {
    try {
      const old = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      if (old.announcement) prevAnnounce = old.announcement;
    } catch {}
  }

  const manifest = {
    schemaVersion: 1,
    packName: '星穹方块 · Arclight 1.20.1',
    packSubtitle: '原版建筑主世界 × 模组冒险世界 × 插件小游戏',
    packVersion: nowTag,
    mcVersion: '1.20.1',
    forgeVersion: '47.4.28',
    versionId: '服务器',
    serverHost: 'play.simpfun.cn',
    serverPort: 18027,
    announcement: prevAnnounce,
    managedDirs: ['mods', 'shaderpacks', 'resourcepacks'],
    forgeRuntime,
    javaRuntime,
    files: manifestFiles
  };

  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  console.log(`Done! launcher-manifest.json written with ${manifestFiles.length} files (packVersion=${nowTag}).`);
}

main().catch(e => { console.error(e); process.exit(1); });
