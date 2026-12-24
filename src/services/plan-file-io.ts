import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';
import { PLAN_FILE_MAX_BYTES } from './plan-file-service';

export interface PickedPlanFile {
  name: string;
  text: string;
}

export const planFileSizeLabel = `${PLAN_FILE_MAX_BYTES / 1024} KB`;

function checkSize(size: number) {
  if (!Number.isSafeInteger(size) || size < 0) throw new Error('无法确认文件大小，请选择本地保存的计划文件。');
  if (size > PLAN_FILE_MAX_BYTES) throw new Error(`计划文件不能超过 ${planFileSizeLabel}。`);
  if (size === 0) throw new Error('所选文件为空。');
}

function pickWebFile(signal?: AbortSignal): Promise<File | null> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      resolve(null);
      return;
    }
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.hidden = true;
    const remove = () => {
      signal?.removeEventListener('abort', cancel);
      input.remove();
    };
    const finish = (file: File | null) => {
      remove();
      resolve(file);
    };
    const cancel = () => finish(null);
    input.addEventListener('change', () => finish(input.files?.[0] ?? null), { once: true });
    input.addEventListener('cancel', cancel, { once: true });
    signal?.addEventListener('abort', cancel, { once: true });
    document.body.appendChild(input);
    try {
      input.click();
    } catch (error) {
      remove();
      reject(error);
    }
  });
}

export async function pickPlanFile(signal?: AbortSignal): Promise<PickedPlanFile | null> {
  if (Platform.OS === 'web') {
    const file = await pickWebFile(signal);
    if (!file || signal?.aborted) return null;
    checkSize(file.size);
    return { name: file.name, text: await file.text() };
  }
  const result = await DocumentPicker.getDocumentAsync({
    type: ['application/json', 'text/plain', 'application/octet-stream'], copyToCacheDirectory: true, multiple: false,
  });
  if (result.canceled) return null;
  const asset = result.assets[0];
  if (!asset) throw new Error('没有读取到所选文件。');
  try {
    if (signal?.aborted) return null;
    if (asset.size !== undefined) checkSize(asset.size);
    const info = await FileSystem.getInfoAsync(asset.uri);
    if (!info.exists || info.isDirectory) throw new Error('这里没有可读取的计划文件。');
    checkSize(info.size);
    return { name: asset.name, text: await FileSystem.readAsStringAsync(asset.uri, { encoding: FileSystem.EncodingType.UTF8 }) };
  } finally {
    if (FileSystem.cacheDirectory && asset.uri.startsWith(FileSystem.cacheDirectory)) {
      await FileSystem.deleteAsync(asset.uri, { idempotent: true }).catch(() => undefined);
    }
  }
}

function planFilename(name: string) {
  const safe = name.normalize('NFKC').replace(/[<>:"/\\|?*\p{Cc}]+/gu, '-').trim();
  return `力迹计划-${Array.from(safe).slice(0, 50).join('') || '未命名'}.json`;
}

export async function sharePlanFile(name: string, text: string): Promise<string> {
  const filename = planFilename(name);
  if (Platform.OS === 'web') {
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    try {
      anchor.click();
    } finally {
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    return `已请求浏览器下载「${filename}」。`;
  }
  if (!FileSystem.cacheDirectory || !(await Sharing.isAvailableAsync())) {
    throw new Error('当前设备无法打开系统分享面板。');
  }
  const directory = `${FileSystem.cacheDirectory}plan-share-${Date.now()}-${Math.random().toString(36).slice(2, 8)}/`;
  const uri = directory + encodeURIComponent(filename);
  await FileSystem.makeDirectoryAsync(directory);
  try {
    await FileSystem.writeAsStringAsync(uri, text, { encoding: FileSystem.EncodingType.UTF8 });
    await Sharing.shareAsync(uri, { mimeType: 'application/json', UTI: 'public.json', dialogTitle: '导出计划文件' });
    return '系统分享面板已关闭。';
  } finally {
    await FileSystem.deleteAsync(directory, { idempotent: true }).catch(() => undefined);
  }
}
