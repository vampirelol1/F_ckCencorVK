// IndexedDB of the extension's own origin: the downloaded update package and the folder the user allowed us to write into.
// (chrome.storage cannot hold folder handles; IndexedDB can, they are structured-cloneable.)

const DB = 'fck-selfupdate'
const STORE = 'kv'

function open() {
    return new Promise((resolve, reject) => {
        const req = indexedDB.open(DB, 1)
        req.onupgradeneeded = () => req.result.createObjectStore(STORE)
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error)
    })
}

async function run(mode, fn) {
    const db = await open()
    try {
        return await new Promise((resolve, reject) => {
            const tx = db.transaction(STORE, mode)
            const request = fn(tx.objectStore(STORE))
            tx.oncomplete = () => resolve(request ? request.result : undefined)
            tx.onerror = () => reject(tx.error)
            tx.onabort = () => reject(tx.error)
        })
    } finally {
        db.close()
    }
}

const get = key => run('readonly', s => s.get(key))
const put = (key, value) => run('readwrite', s => s.put(value, key))
const del = key => run('readwrite', s => s.delete(key))

/** @returns {Promise<{version:string, files:{path:string, bytes:Uint8Array}[]}|undefined>} */
export const getStaged = () => get('staged')
export const putStaged = pkg => put('staged', pkg)
export const clearStaged = () => del('staged')
export const getFolder = () => get('folder')
export const putFolder = handle => put('folder', handle)
export const getReportFolder = () => get('report_folder')
export const putReportFolder = handle => put('report_folder', handle)
export const clearReportFolder = () => del('report_folder')
