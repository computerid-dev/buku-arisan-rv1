'use strict';

// Semua data disimpan lokal di perangkat (localStorage), tidak ada server.
const Store = (() => {
  const KEY = 'bukuarisan_data_v1';
  const blank = () => ({ settings: { shop: '' }, members: [], groups: [] });
  let data = blank();

  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (raw && Array.isArray(raw.members) && Array.isArray(raw.groups)) {
      data = { settings: { ...blank().settings, ...(raw.settings || {}) }, members: raw.members, groups: raw.groups };
    }
  } catch (e) { /* data rusak atau belum ada, mulai dari kosong */ }

  const save = () => {
    try { localStorage.setItem(KEY, JSON.stringify(data)); return true; } catch (e) { return false; }
  };

  const newId = (prefix) => {
    const rnd = crypto.getRandomValues(new Uint8Array(6));
    return `${prefix}${Array.from(rnd, (b) => b.toString(36).padStart(2, '0')).join('').slice(0, 10)}`;
  };

  return { get data() { return data; }, save, newId };
})();
