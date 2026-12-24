const databaseName = 'kinetic-atlas-user-recovery';
const storeName = 'upgrade-copies';

/** IndexedDB 只保存升级恢复副本，主训练状态继续使用原键。 */
export function createWebUserStateRecovery(getIndexedDB: () => IDBFactory) {
  let opening: Promise<IDBDatabase> | undefined;

  function open() {
    if (opening) return opening;
    const attempt = new Promise<IDBDatabase>((resolve, reject) => {
      const request = getIndexedDB().open(databaseName, 1);
      let blocked = false;
      request.onupgradeneeded = () => { request.result.createObjectStore(storeName); };
      request.onerror = () => reject(request.error);
      request.onblocked = () => {
        blocked = true;
        reject(new Error('恢复副本数据库正在被其他页面使用。'));
      };
      request.onsuccess = () => {
        const database = request.result;
        if (blocked) { database.close(); return; }
        database.onversionchange = () => {
          database.close();
          if (opening === attempt) opening = undefined;
        };
        database.onclose = () => { if (opening === attempt) opening = undefined; };
        resolve(database);
      };
    });
    opening = attempt;
    void attempt.catch(() => { if (opening === attempt) opening = undefined; });
    return attempt;
  }

  async function run<T>(mode: IDBTransactionMode, operation: (store: IDBObjectStore, result: (value: T) => void) => void): Promise<T> {
    const database = await open();
    return new Promise<T>((resolve, reject) => {
      const transaction = database.transaction(storeName, mode, mode === 'readwrite' ? { durability: 'strict' } : undefined);
      let value: T;
      transaction.oncomplete = () => resolve(value);
      transaction.onabort = () => reject(transaction.error ?? new Error('恢复副本事务已中止。'));
      operation(transaction.objectStore(storeName), (result) => { value = result; });
    });
  }

  function getItem(key: string) {
    return run<string | null>('readonly', (store, result) => {
      const request = store.get(key);
      request.onsuccess = () => { result(typeof request.result === 'string' ? request.result : null); };
    });
  }

  return {
    getItem,
    getAllKeys: () => run<readonly string[]>('readonly', (store, result) => {
      const request = store.getAllKeys();
      request.onsuccess = () => { result(request.result.filter((key): key is string => typeof key === 'string')); };
    }),
    // 凭据清理沿用已有存储接口，只更新完成核对的旧副本。
    setItem: (key: string, value: string) => run<void>('readwrite', (store) => { store.put(value, key); }),
    async ensureCopy(key: string, value: string) {
      await run<void>('readwrite', (store) => {
        const request = store.get(key);
        request.onsuccess = () => {
          // 同源标签页串行核对同一键，重试和并行恢复不得覆盖已有副本。
          if (request.result === undefined) store.add(value, key);
        };
      });
      // 请求成功不代表事务提交，提交后重读核对再开放主键迁移。
      if (await getItem(key) !== value) throw new Error('升级前的恢复副本未能核对。');
    },
  };
}
