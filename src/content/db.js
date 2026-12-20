// Local overrides live in the page origin's IndexedDB (like the original addon kept them in the app's IndexedDB).
// One record per track: { key, patch, audio?: { blob, name, type }, updatedAt }.
// Audio files are Blobs, stored natively by IndexedDB (no base64).

const DB_NAME = 'fckcensor-vk'
const STORE = 'tracks'

function openDb() {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, 1)
        request.onupgradeneeded = () => {
            if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE, { keyPath: 'key' })
        }
        request.onsuccess = () => {
            request.result.onversionchange = () => request.result.close()
            resolve(request.result)
        }
        request.onerror = () => reject(request.error)
    })
}

function run(db, mode, action) {
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, mode)
        let result
        const request = action(tx.objectStore(STORE))
        if (request) request.onsuccess = () => (result = request.result)
        tx.oncomplete = () => resolve(result)
        tx.onerror = () => reject(tx.error)
        tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'))
    })
}

/** @returns {Promise<{all():Promise<object[]>, put(rec):Promise<void>, remove(key):Promise<void>, clear():Promise<void>}>} */
export async function openLocalDb() {
    const db = await openDb()
    return {
        all: () => run(db, 'readonly', s => s.getAll()),
        put: record => run(db, 'readwrite', s => s.put(record)),
        remove: key => run(db, 'readwrite', s => s.delete(key)),
        clear: () => run(db, 'readwrite', s => s.clear()),
    }
}
