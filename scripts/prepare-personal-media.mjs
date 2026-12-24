import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { parseArgs, parseEnv } from 'node:util';
import { defaultDataset, projectRoot, uniqueById } from './dataset-files.mjs';

const exerciseCount = 1_324;
const maxMediaBytes = 12 * 1024 * 1024;
const exerciseFile = 'src/data/normalized/exercises.normalized.json';
const mediaFields = [
  ['imagePath', /^images\/[0-9]{4}-[A-Za-z0-9_-]+\.jpg$/],
  ['gifPath', /^videos\/[0-9]{4}-[A-Za-z0-9_-]+\.gif$/],
];

function status(file) {
  return fs.lstatSync(file, { throwIfNoEntry: false });
}

function within(directory, target) {
  const relative = path.relative(directory, target);
  return !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`);
}

function requireDirectory(directory) {
  const stat = status(directory);
  if (!stat?.isDirectory() || path.relative(directory, fs.realpathSync(directory)) !== '') {
    throw new Error('目录缺失或通过链接重定向。');
  }
}

function getBuildProject(value) {
  if (!value) throw new Error('请通过 --project 指定独立的 Android 构建副本。');
  const project = path.resolve(value);
  requireDirectory(project);
  const source = fs.realpathSync(projectRoot);
  if (within(source, project) || within(project, source)) throw new Error('构建副本必须在源码仓库之外。');
  for (let parent = project; ; parent = path.dirname(parent)) {
    if (status(path.join(parent, '.git'))) throw new Error('选定的目录受 Git 管理。');
    if (parent === path.dirname(parent)) break;
  }
  requireDirectory(path.join(project, 'android/app/src/main'));
  requireDirectory(path.join(project, 'src/data/normalized'));
  if (!status(path.join(project, 'android/app/build.gradle'))?.isFile()) {
    throw new Error('独立构建副本缺少生成的 Android 工程。');
  }
  return project;
}

function readBaseUrl() {
  const env = path.join(projectRoot, '.env');
  if (!status(env)?.isFile()) throw new Error('缺少源目录的本机 .env 文件。');
  const value = parseEnv(fs.readFileSync(env, 'utf8')).EXPO_PUBLIC_EXERCISE_ASSET_BASE_URL;
  const authority = typeof value === 'string' ? /^https:\/\/([^/]+)/i.exec(value)?.[1] : undefined;
  const url = authority && URL.parse(value);
  if (!url || url.protocol !== 'https:' || authority.includes('@') || /[?#\\\s]/u.test(value)) {
    throw new Error('EXPO_PUBLIC_EXERCISE_ASSET_BASE_URL 必须是无凭据、查询或片段的 HTTPS 基准地址。');
  }
  return url.href.replace(/\/+$/u, '');
}

function getMediaPaths(project) {
  const catalog = fs.readFileSync(path.join(projectRoot, exerciseFile));
  if (!catalog.equals(fs.readFileSync(path.join(project, exerciseFile)))) {
    throw new Error('源目录与构建副本的标准化动作数据不一致。');
  }
  const byId = uniqueById(JSON.parse(catalog.toString('utf8')), 'id', '标准化动作数据');
  if (byId.size !== exerciseCount) throw new Error(`标准化动作数据应有 ${exerciseCount} 条。`);

  const resources = [];
  const unique = new Set();
  for (const [id, exercise] of byId) {
    for (const [field, pattern] of mediaFields) {
      const relative = exercise[field];
      if (typeof relative !== 'string' || !pattern.test(relative) || unique.has(relative.toLowerCase())) {
        throw new Error(`动作 ${id} 的 ${field} 缺失、重复或路径不安全。`);
      }
      unique.add(relative.toLowerCase());
      resources.push(relative);
    }
  }
  return resources;
}

function hasMediaSignature(bytes, relative) {
  if (relative.endsWith('.jpg')) {
    return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff && bytes.at(-2) === 0xff && bytes.at(-1) === 0xd9;
  }
  const header = bytes.toString('ascii', 0, 6);
  return (header === 'GIF87a' || header === 'GIF89a') && bytes.at(-1) === 0x3b;
}

function stageMedia(media, relative) {
  const source = path.join(defaultDataset, relative);
  const stat = status(source);
  if (!stat?.isFile() || stat.size < 16 || stat.size > maxMediaBytes) {
    throw new Error(`媒体文件缺失、类型不符或大小超出范围：${relative}`);
  }
  const bytes = fs.readFileSync(source);
  if (bytes.length !== stat.size || !hasMediaSignature(bytes, relative)) {
    throw new Error(`媒体文件格式或大小不符：${relative}`);
  }
  fs.writeFileSync(path.join(media, relative), bytes, { flag: 'wx' });
  return {
    bytes: bytes.length,
    // COS 单段对象的 ETag 使用 MD5，SHA-256 用于核对构建资源。
    md5: createHash('md5').update(bytes).digest('hex'),
    sha256: createHash('sha256').update(bytes).digest('hex'),
  };
}

function preparePersonalMedia(project, baseUrl, mediaPaths) {
  for (const directory of ['images', 'videos']) requireDirectory(path.join(defaultDataset, directory));
  const assets = path.join(project, 'android/app/src/main/assets');
  const destination = path.join(assets, 'liji-media');
  // React Native 的 Android 打包任务将 TypeScript 文件纳入增量输入。
  const manifest = path.join(project, 'src/data/personal-media.ts');
  if (status(assets)) requireDirectory(assets);
  if (status(destination)) requireDirectory(destination);
  const manifestStatus = status(manifest);
  if (manifestStatus && !manifestStatus.isFile()) throw new Error('媒体配置文件必须是普通文件。');

  const staging = path.join(project, '.liji-media-staging');
  const stagedMedia = path.join(staging, 'assets');
  const stagedManifest = path.join(staging, 'manifest.ts');
  const previousMedia = path.join(staging, 'previous-assets');
  let retainStaging = false;
  fs.mkdirSync(staging, { mode: 0o700 });
  try {
    for (const directory of ['images', 'videos']) fs.mkdirSync(path.join(stagedMedia, directory), { recursive: true });
    const resources = Object.fromEntries(mediaPaths.map((relative) => [relative, stageMedia(stagedMedia, relative)]));
    const manifestModule = `const manifest: unknown = ${JSON.stringify({ baseUrl, resources }, null, 2)};\n\nexport default manifest;\n`;
    fs.writeFileSync(stagedManifest, manifestModule, { encoding: 'utf8', flag: 'wx', mode: 0o600 });

    if (!status(assets)) fs.mkdirSync(assets);
    if (status(destination)) fs.renameSync(destination, previousMedia);
    let installed = false;
    try {
      fs.renameSync(stagedMedia, destination);
      installed = true;
      fs.renameSync(stagedManifest, manifest);
    } catch (error) {
      retainStaging = true;
      if (installed) fs.renameSync(destination, stagedMedia);
      if (status(previousMedia)) fs.renameSync(previousMedia, destination);
      retainStaging = false;
      throw error;
    }

    const bytes = Object.values(resources).reduce((total, entry) => total + entry.bytes, 0);
    process.stdout.write(`自用媒体准备完成，${exerciseCount} 张 JPG、${exerciseCount} 个 GIF，共 ${bytes} 字节。\n`);
  } finally {
    if (!retainStaging) fs.rmSync(staging, { recursive: true, force: true });
  }
}

try {
  const { values } = parseArgs({ options: { project: { type: 'string' } } });
  const project = getBuildProject(values.project);
  preparePersonalMedia(project, readBaseUrl(), getMediaPaths(project));
} catch (error) {
  process.stderr.write(`自用媒体准备失败。${error.message}\n`);
  process.exitCode = 1;
}
