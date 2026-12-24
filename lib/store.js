'use strict';

// Access data lives in dedicated database keys, not in NodeBB plugin settings:
// anyone holding the `admin:settings` privilege can read and overwrite plugin
// settings, and nested values do not survive there on Redis.
const db = require.main.require('./src/database');
const cache = require.main.require('./src/cache');

const PREFIX = 'nodebb-plugin-file-manager:v1';
const MANAGERS_KEY = PREFIX + ':managers';
const ACCESS_KEY = PREFIX + ':access';
const LEGACY_KEY = 'settings:nodebb-plugin-file-manager';
const ROLES = ['viewer', 'editor', 'manager'];

let accessQueue = Promise.resolve();

const credentialKey = uid => PREFIX + ':credentials:' + uid;

async function getAccess() {
    const data = await db.getObject(ACCESS_KEY);
    return Object.entries(data || {})
        .filter(([uid, role]) => /^[1-9]\d{0,11}$/.test(uid) && ROLES.includes(role))
        .map(([uid, role]) => ({ uid, role }));
}

function setAccess(users) {
    const write = accessQueue.then(async () => {
        const next = Object.fromEntries(users.map(({ uid, role }) => [String(uid), role]));
        const removed = Object.keys(await db.getObject(ACCESS_KEY) || {}).filter(uid => !(uid in next));
        // Revoke first, so an interrupted write never leaves extra access behind.
        if (removed.length) await db.deleteObjectFields(ACCESS_KEY, removed);
        if (users.length) await db.setObject(ACCESS_KEY, next);
    });
    accessQueue = write.catch(() => {});
    return write;
}

async function isBootstrapManager(uid) {
    return Boolean(await db.isSetMember(MANAGERS_KEY, String(uid)));
}

async function addBootstrapManager(uid) {
    await db.setAdd(MANAGERS_KEY, String(uid));
}

async function getCredential(uid) {
    const record = await db.getObject(credentialKey(uid));
    return record && typeof record.salt === 'string' && typeof record.hash === 'string' ? record : null;
}

async function setCredential(uid, { salt, hash, updatedAt }) {
    await db.setObject(credentialKey(uid), { salt, hash, updatedAt });
}

async function deleteCredential(uid) {
    await db.delete(credentialKey(uid));
}

// Versions up to 0.8.0 kept access data in plugin settings. It is never trusted
// or imported, because it could have been edited there; it is only removed.
async function removeLegacySettings() {
    const list = LEGACY_KEY + ':sorted-list:allowedUsers';
    const orders = await db.getSortedSetRange(list, 0, -1);
    await db.deleteAll([
        ...orders.map(order => list + ':' + order),
        list,
        LEGACY_KEY + ':sorted-lists',
        LEGACY_KEY
    ]);
    cache.del(LEGACY_KEY);
}

module.exports = {
    getAccess,
    setAccess,
    isBootstrapManager,
    addBootstrapManager,
    getCredential,
    setCredential,
    deleteCredential,
    removeLegacySettings
};
