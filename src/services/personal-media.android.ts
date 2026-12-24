import AsyncStorage from '@react-native-async-storage/async-storage';
import { requireOptionalNativeModule } from 'expo';
import { fetch as expoFetch } from 'expo/fetch';
import { File } from 'expo-file-system';
import * as FileSystem from 'expo-file-system/legacy';
import { exercises } from '@/data';
import manifest from '@/data/personal-media';
import { readPersonalMediaCatalog } from './personal-media-catalog';
import { createPersonalMediaService } from './personal-media-service';
import { createPersonalMediaStorage, type VerifyPersonalImage } from './personal-media-storage';

interface LijiMediaModule {
  isWifi: () => Promise<boolean>;
  verifyImage: VerifyPersonalImage;
}

const settingsKey = 'liji-personal-media-settings-v1';
const catalog = readPersonalMediaCatalog(manifest, exercises);
const native = catalog ? requireOptionalNativeModule<LijiMediaModule>('LijiMedia') : null;
const documentDirectory = FileSystem.documentDirectory;

export const isPersonalMediaBuild = catalog !== null;
export const personalMedia = createPersonalMediaService(catalog, catalog && native && typeof native.verifyImage === 'function'
  && typeof native.isWifi === 'function' && documentDirectory?.startsWith('file:///') ? {
    storage: createPersonalMediaStorage(catalog, documentDirectory, {
      info: (uri) => FileSystem.getInfoAsync(uri),
      makeDirectory: (uri) => FileSystem.makeDirectoryAsync(uri, { intermediates: true }),
      readDirectory: (uri) => FileSystem.readDirectoryAsync(uri),
      readText: (uri) => FileSystem.readAsStringAsync(uri),
      writeText: (uri, text) => FileSystem.writeAsStringAsync(uri, text),
      writeBytes: async (uri, bytes) => {
        const file = new File(uri);
        file.create({ overwrite: true });
        file.write(bytes);
      },
      move: (from, to) => FileSystem.moveAsync({ from, to }),
      remove: (uri) => FileSystem.deleteAsync(uri, { idempotent: true }),
    }, (uri, mime, bytes) => native.verifyImage(uri, mime, bytes)),
    fetchMedia: (url, init) => expoFetch(url, init),
    isWifi: () => native.isWifi(),
    readSettings: () => AsyncStorage.getItem(settingsKey),
    writeSettings: (value) => AsyncStorage.setItem(settingsKey, value),
  } : undefined);
