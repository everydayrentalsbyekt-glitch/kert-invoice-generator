/* KERT Invoice Generator — on-device storage (IndexedDB).
 * Stores:
 *   settings   key/value
 *   clients    {id, name, address, unitPrice}
 *   deliveries {id, clientId, date 'YYYY-MM-DD', month 'YYYY-MM', qty, unitPrice, description, drNo, thumb, hasPhoto, createdAt}
 *   photos     {id (= delivery id), blob}
 *   invoices   {id 'clientId|YYYY-MM', clientId, month, status, total, generatedAt}
 */
const DB = (() => {
  const NAME = 'kert-invoice-generator';
  const VERSION = 1;
  let dbp;

  function open() {
    if (dbp) return dbp;
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open(NAME, VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        db.createObjectStore('settings');
        db.createObjectStore('clients', { keyPath: 'id' });
        const d = db.createObjectStore('deliveries', { keyPath: 'id' });
        d.createIndex('month', 'month');
        db.createObjectStore('photos', { keyPath: 'id' });
        db.createObjectStore('invoices', { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbp;
  }

  function wrap(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function store(name, mode = 'readonly') {
    const db = await open();
    return db.transaction(name, mode).objectStore(name);
  }

  const api = {
    async get(name, key) { return wrap((await store(name)).get(key)); },
    async all(name) { return wrap((await store(name)).getAll()); },
    async put(name, value, key) {
      const s = await store(name, 'readwrite');
      return wrap(key === undefined ? s.put(value) : s.put(value, key));
    },
    async del(name, key) { return wrap((await store(name, 'readwrite')).delete(key)); },
    async clear(name) { return wrap((await store(name, 'readwrite')).clear()); },
    async byMonth(month) {
      const s = await store('deliveries');
      return wrap(s.index('month').getAll(month));
    },
    uid() {
      return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    },
  };
  return api;
})();
