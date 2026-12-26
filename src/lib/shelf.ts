/** A place for what is too big for localStorage, by key. What is put as the window goes is there when it opens again. */
export function shelf<Value>(name: string) {
  let opening: Promise<IDBDatabase> | null = null;
  let here: IDBDatabase | null = null;
  const lost = () => (here = opening = null);
  const open = () =>
    (opening ??= new Promise<IDBDatabase>((done, fail) => {
      const asked = indexedDB.open(name, 1);
      asked.onupgradeneeded = () => asked.result.createObjectStore("kept");
      asked.onsuccess = () => {
        here = asked.result;
        // As when the disk fills up. It is opened again the next time.
        here.onclose = lost;
        done(here);
      };
      asked.onerror = () => fail(asked.error ?? new Error("The browser keeps nothing here"));
    }).catch((failure: unknown) => {
      lost();
      throw failure;
    }));

  const change = (database: IDBDatabase, act: (kept: IDBObjectStore) => void) =>
    new Promise<void>((done, fail) => {
      const turn = database.transaction("kept", "readwrite");
      act(turn.objectStore("kept"));
      turn.oncomplete = () => done();
      // One that fails leaves what was there before.
      turn.onerror = turn.onabort = () => fail(turn.error ?? new Error("It could not be kept"));
      // At once: a window that goes does not wait for it to end by itself.
      turn.commit();
    });
  /** With nothing to wait for once it is open, so it can be asked for as the window goes. */
  const write = (act: (kept: IDBObjectStore) => void) => (here ? change(here, act) : open().then((database) => change(database, act)));

  const read = async <Answer>(ask: (kept: IDBObjectStore) => IDBRequest<Answer>) => {
    const database = await open();
    return new Promise<Answer>((done, fail) => {
      const asked = ask(database.transaction("kept").objectStore("kept"));
      asked.onsuccess = () => done(asked.result);
      asked.onerror = () => fail(asked.error ?? new Error("It could not be read"));
    });
  };

  return {
    put: (key: string, value: Value) => write((kept) => kept.put(value, key)),
    drop: (key: string) => write((kept) => kept.delete(key)),
    get: (key: string): Promise<Value | undefined> => read((kept) => kept.get(key) as IDBRequest<Value | undefined>),
    keys: (): Promise<string[]> => read((kept) => kept.getAllKeys() as IDBRequest<string[]>),
  };
}
