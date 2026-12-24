import {
  createRecoveryPointStorage, recoveryPointNames, RecoveryPointChangedError, type RecoveryPointFiles,
} from './recovery-point-repository';

export * from './recovery-point-repository';

const recoveryPointNamespace = {
  databaseName: 'kinetic-atlas-local-recovery-points', storeName: 'recovery-points', names: recoveryPointNames,
};

export function createBrowserRecoveryPointFiles(getIndexedDB: () => IDBFactory, {
  databaseName, storeName, names,
} = recoveryPointNamespace): RecoveryPointFiles {
  let opening: Promise<IDBDatabase> | undefined;

  function open() {
    if (opening) return opening;
    const promise = new Promise<IDBDatabase>((resolve, reject) => {
      const request = getIndexedDB().open(databaseName, 1);
      let blocked = false;
      request.onupgradeneeded = () => { request.result.createObjectStore(storeName); };
      request.onblocked = () => {
        blocked = true;
        reject(new Error('恢复点数据库正在被其他标签页使用。'));
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const database = request.result;
        if (blocked) { database.close(); return; }
        const reset = () => { if (opening === promise) opening = undefined; };
        database.onclose = reset;
        database.onversionchange = () => { database.close(); reset(); };
        resolve(database);
      };
    });
    opening = promise;
    void promise.catch(() => { if (opening === promise) opening = undefined; });
    return promise;
  }

  async function run<T>(mode: IDBTransactionMode, action: (
    store: IDBObjectStore, result: (value: T) => void, fail: (error: Error) => void,
  ) => void): Promise<T> {
    const database = await open();
    return new Promise<T>((resolve, reject) => {
      const transaction = database.transaction(storeName, mode, mode === 'readwrite' ? { durability: 'strict' } : undefined);
      let result: T;
      let failure: Error | undefined;
      transaction.oncomplete = () => resolve(result);
      transaction.onabort = () => reject(failure ?? transaction.error ?? new Error('恢复点事务已中止。'));
      action(transaction.objectStore(storeName), (value) => { result = value; }, (error) => {
        failure = error;
        transaction.abort();
      });
    });
  }

  function mutate(operation: (store: IDBObjectStore) => void, expectedKeys?: readonly string[]) {
    return run<void>('readwrite', (store, _result, fail) => {
      if (!expectedKeys) {
        operation(store);
        return;
      }
      const request = store.getAllKeys();
      request.onsuccess = () => {
        const known = names(request.result);
        if (known.length !== expectedKeys.length || known.some((key, index) => key !== expectedKeys[index])) {
          fail(new RecoveryPointChangedError());
        } else {
          operation(store);
        }
      };
    });
  }

  return {
    keys: () => run('readonly', (store, result) => {
      const request = store.getAllKeys();
      request.onsuccess = () => result(names(request.result));
    }),
    get: (name) => run('readonly', (store, result) => {
      const request = store.get(name);
      request.onsuccess = () => result(typeof request.result === 'string' ? request.result : null);
    }),
    add: (name, content, expectedKeys) => mutate((store) => { store.add(content, name); }, expectedKeys),
    remove: (names, expectedKeys) => mutate((store) => { for (const name of names) store.delete(name); }, expectedKeys),
  };
}

// 与主状态、迁移副本和远端同步各自隔离。初始化时不访问浏览器存储。
export const recoveryPointStorage = createRecoveryPointStorage(createBrowserRecoveryPointFiles(() => globalThis.indexedDB));
