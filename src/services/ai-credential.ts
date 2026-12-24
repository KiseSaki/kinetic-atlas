import AsyncStorage from '@react-native-async-storage/async-storage';
import { createAICredential } from './ai-credential-shared';

export type { AICredentialSnapshot } from './ai-credential-shared';

export interface NativeCredentialStorage {
  newId(): string;
  readBinding(): Promise<string | null>;
  writeBinding(value: string): Promise<void>;
  readSecret(): Promise<string | null>;
  writeSecret(value: string): Promise<void>;
  deleteSecret(): Promise<void>;
}

export function createNativeAICredential(storage: NativeCredentialStorage) {
  async function mark(value: string) {
    await storage.writeBinding(value);
    if (await storage.readBinding() !== value) throw new Error('本机标记核验失败');
  }

  async function saveAndBind(key: string, endpointScope = '') {
    const id = storage.newId();
    const binding = endpointScope ? `scoped:${id}` : id;
    const record = endpointScope ? JSON.stringify({ id, endpointScope, key }) : `${id}:${key}`;
    await storage.writeSecret(record);
    if (await storage.readSecret() !== record) throw new Error('凭据写入核验失败');
    await mark(binding);
  }

  return createAICredential({
    async restore(legacy, endpointScope) {
      const binding = await storage.readBinding();
      if (binding === 'clearing') return null;
      if (binding === 'cleared') return '';
      if (binding === 'saving') throw new Error('上次保存未完成');
      if (binding === null) {
        // 卸载后系统可能保留旧条目。没有本机标记时只接受已校验的旧版主记录。
        if (endpointScope) return '';
        if (legacy) await saveAndBind(legacy);
        return legacy;
      }
      const record = await storage.readSecret();
      if (binding.startsWith('scoped:')) {
        const stored = JSON.parse(record ?? 'null') as { id: string; endpointScope: string; key: string } | null;
        if (!stored || binding !== `scoped:${stored.id}` || typeof stored.key !== 'string' || !stored.key) throw new Error('本机凭据不匹配');
        return endpointScope && stored.endpointScope === endpointScope ? stored.key : '';
      }
      if (endpointScope) return '';
      const prefix = binding + ':';
      if (!binding || !record?.startsWith(prefix) || record.length === prefix.length) throw new Error('本机凭据不匹配');
      return record.slice(prefix.length);
    },
    async save(key, endpointScope) {
      // 未完成的主动改密不能在下次启动时被旧主记录覆盖。此标记本身不授权读取。
      await mark('saving');
      await saveAndBind(key, endpointScope);
    },
    async clear() {
      // 即使本机标记写入失败，也要尝试移除系统条目，避免下次启动旧绑定仍可用。
      const revoked = await mark('clearing').then(() => true, () => false);
      await storage.deleteSecret();
      if (await storage.readSecret() !== null || !revoked) throw new Error('凭据清除核验失败');
      await mark('cleared');
    },
  });
}

const bindingKey = 'kinetic-atlas.ai-credential.binding.v1';
const secretKey = 'kinetic-atlas.ai-credential.v1';

async function openVault() {
  const vault = await import('expo-secure-store');
  if (!await vault.isAvailableAsync()) throw new Error('安全存储不可用');
  const options = { keychainService: secretKey, keychainAccessible: vault.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
  return { vault, options };
}

export const aiCredential = createNativeAICredential({
  newId: () => globalThis.expo.uuidv4(),
  readBinding: () => AsyncStorage.getItem(bindingKey),
  writeBinding: (value) => AsyncStorage.setItem(bindingKey, value),
  async readSecret() {
    const { vault, options } = await openVault();
    return vault.getItemAsync(secretKey, options);
  },
  async writeSecret(value) {
    const { vault, options } = await openVault();
    await vault.setItemAsync(secretKey, value, options);
  },
  async deleteSecret() {
    const { vault, options } = await openVault();
    await vault.deleteItemAsync(secretKey, options);
  },
});
