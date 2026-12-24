type CredentialOperation = 'restoring' | 'saving' | 'clearing';

export interface AICredentialSnapshot {
  readonly scope: 'device' | 'session';
  readonly status: 'idle' | 'ready' | 'error' | CredentialOperation;
  readonly revision: number;
  readonly available: boolean;
  readonly error: string | null;
  readonly clearPending: boolean;
}

export interface DeviceCredential {
  // 空字符串表示没有凭据，null 表示上次清除尚未核验。
  restore(legacy: string, endpointScope: string): Promise<string | null>;
  save(key: string, endpointScope: string): Promise<void>;
  clear(): Promise<void>;
}

const failureText = {
  restoring: '无法读取本机 AI 凭据，请重试或重新填写。训练仍可使用。',
  saving: '无法核验本机安全存储，AI 凭据未启用，请重新填写。训练仍可使用。',
  clearing: 'AI 凭据已停用，尚未核实本机清除结果，请重试清除。',
};

export function createAICredential(device?: DeviceCredential) {
  const scope = device ? 'device' : 'session';
  let key = '';
  let keyScope = '';
  let sessionCleared = false;
  let queue = Promise.resolve(true);
  const listeners = new Set<() => void>();
  let snapshot: AICredentialSnapshot = Object.freeze({
    scope, status: 'idle', revision: 0, available: false, error: null, clearPending: false,
  });

  function publish(status: AICredentialSnapshot['status'], revision: number, value = '', error: string | null = null, clearPending = false, endpointScope = '') {
    key = value;
    keyScope = endpointScope;
    snapshot = Object.freeze({ scope, status, revision, available: Boolean(key), error, clearPending });
    for (const listener of listeners) listener();
  }

  function run(operation: CredentialOperation, input = '', endpointScope = ''): Promise<boolean> {
    if (snapshot.clearPending && operation !== 'clearing') return Promise.resolve(false);
    if (!device && operation === 'restoring' && key && keyScope === endpointScope) return Promise.resolve(true);
    // 主记录重新载入时若用户正在主动保存，只等本次保存，不再排入旧值迁移。
    if (operation === 'restoring' && snapshot.status === 'saving') return queue;

    const revision = snapshot.revision + 1;
    const value = input.trim();
    const clearing = operation === 'clearing';
    // 先撤销旧请求，再等待队列里的设备操作。即使改回相同的值，也必须重新确认。
    publish(operation, revision, '', null, clearing);
    if (operation === 'saving' && !value) {
      publish('error', revision, '', '请填写 AI 凭据。');
      return Promise.resolve(false);
    }
    if (!device) {
      if (clearing) sessionCleared = true;
      publish('ready', revision, operation === 'restoring' && sessionCleared ? '' : value, null, false, endpointScope);
      return Promise.resolve(true);
    }

    const task = queue.then(async () => {
      if (revision !== snapshot.revision && !clearing) return false;
      let restored: string | null = value;
      try {
        if (clearing) await device.clear();
        else if (operation === 'saving') await device.save(value, endpointScope);
        else restored = await device.restore(value, endpointScope);
      } catch {
        // 系统异常可能含有传入的原文，不能透传给界面或日志。
        if (revision === snapshot.revision) publish('error', revision, '', failureText[operation], clearing);
        return false;
      }
      if (revision !== snapshot.revision) return false;
      if (restored === null) {
        publish('error', revision, '', failureText.clearing, true);
        return false;
      }
      publish('ready', revision, restored, null, false, endpointScope);
      return true;
    });
    queue = task;
    return task;
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    readKey: () => key,
    readFor: (endpointScope: string) => keyScope === endpointScope ? key : '',
    save: (value: string, endpointScope = '') => run('saving', value, endpointScope),
    clear: () => run('clearing'),
    restore: (legacy?: string, endpointScope = '') => run('restoring', legacy, endpointScope),
    deactivate() {
      if (!snapshot.clearPending) publish('idle', snapshot.revision + 1);
    },
  };
}
