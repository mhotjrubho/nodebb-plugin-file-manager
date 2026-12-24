'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

// In-memory stand-in for NodeBB's database. Like Redis, it keeps only strings.
const hashes = new Map();
const sets = new Map();
const db = {
    async getObject(key) { return hashes.has(key) ? { ...hashes.get(key) } : null; },
    async setObject(key, data) {
        const strings = Object.entries(data).map(([field, value]) => [field, String(value)]);
        hashes.set(key, { ...hashes.get(key), ...Object.fromEntries(strings) });
    },
    async deleteObjectFields(key, fields) { fields.forEach(field => delete hashes.get(key)[field]); },
    async delete(key) { hashes.delete(key); sets.delete(key); },
    async deleteAll(keys) { for (const key of keys) await db.delete(key); },
    async setAdd(key, value) { sets.set(key, (sets.get(key) || new Set()).add(value)); },
    async isSetMember(key, value) { return Boolean(sets.get(key)?.has(value)); },
    async getSortedSetRange() { return ['0']; }
};

// This file is require.main when it runs, so other modules must still load normally.
const nodebb = { './src/database': db, './src/cache': { del() {} } };
const originalRequire = require.main.require;
require.main.require = function (id) { return nodebb[id] || originalRequire.call(this, id); };
const store = require('../lib/store');

test.beforeEach(() => { hashes.clear(); sets.clear(); });

test('credentials and managers survive string-only storage', async () => {
    await store.addBootstrapManager(1);
    await store.setCredential(1, { salt: 'aa', hash: 'bb', updatedAt: 'now' });
    assert.equal(await store.isBootstrapManager(1), true);
    assert.equal(await store.isBootstrapManager(2), false);
    assert.deepEqual(await store.getCredential(1), { salt: 'aa', hash: 'bb', updatedAt: 'now' });
    await store.deleteCredential(1);
    assert.equal(await store.getCredential(1), null);
});

test('saving the access list revokes users left out of it', async () => {
    await store.setAccess([{ uid: '2', role: 'editor' }, { uid: '3', role: 'manager' }]);
    await store.setAccess([{ uid: '2', role: 'viewer' }]);
    assert.deepEqual(await store.getAccess(), [{ uid: '2', role: 'viewer' }]);
    await store.setAccess([]);
    assert.deepEqual(await store.getAccess(), []);
});

test('plugin settings never grant access and are cleaned up', async () => {
    const legacy = 'settings:nodebb-plugin-file-manager';
    await db.setObject(legacy, { managerAdmins: '5' });
    await db.setObject(legacy + ':sorted-list:allowedUsers:0', { uid: '5', role: 'manager' });
    assert.equal(await store.isBootstrapManager(5), false);
    assert.deepEqual(await store.getAccess(), []);
    await store.removeLegacySettings();
    assert.equal(hashes.size, 0);
});
