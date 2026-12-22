// Читает закладки Google Chrome с этого же компьютера. Только чтение: в Chrome ничего не меняется.
const path = require('path');
const fs = require('fs/promises');
const os = require('os');

const chromeDir = () => path.join(process.env.LOCALAPPDATA || '', 'Google', 'Chrome', 'User Data');
const readJson = async (file) => { try { return JSON.parse(await fs.readFile(file, 'utf8')); } catch { return null; } };
const isProfile = (id) => typeof id === 'string' && /^(Default|Profile \d+)$/.test(id);

function clean(node) {
  if (node?.type === 'url') return /^https?:/i.test(node.url) ? { title: node.name || node.url, url: node.url } : null;
  if (!Array.isArray(node?.children)) return null;
  return { title: node.name || 'Без названия', children: node.children.map(clean).filter(Boolean) };
}
// У Chrome бывает два файла: закладки компьютера и закладки аккаунта. Берём оба.
async function readTrees(profile) {
  const dir = path.join(chromeDir(), profile);
  const files = await Promise.all(['AccountBookmarks', 'Bookmarks'].map((f) => readJson(path.join(dir, f))));
  const take = (root) => {
    const seen = new Set();
    return files.flatMap((f) => clean(f?.roots?.[root])?.children || []).filter((n) => {
      const id = JSON.stringify(n);
      return !seen.has(id) && seen.add(id);
    });
  };
  if (!files.some(Boolean)) return null;
  return { bar: take('bookmark_bar'), other: take('other'), mobile: take('synced') };
}
const count = (list) => list.reduce((n, x) => n + (x.children ? count(x.children) : 1), 0);
const total = (t) => count(t.bar) + count(t.other) + count(t.mobile);

async function profiles() {
  const names = (await readJson(path.join(chromeDir(), 'Local State')))?.profile?.info_cache || {};
  let ids = [];
  try { ids = (await fs.readdir(chromeDir())).filter(isProfile); } catch { /* Chrome не установлен */ }
  const out = [];
  for (const id of ids) {
    const trees = await readTrees(id);
    if (trees) out.push({ id, name: names[id]?.name || id, count: total(trees) });
  }
  return out.sort((a, b) => b.count - a.count);
}

// Значки сайтов. Chrome держит базу открытой, поэтому читаем копию. Не вышло — закладки будут без значков.
async function addIcons(profile, trees) {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'doska-'));
  let db;
  try {
    const file = path.join(tmp, 'icons.db');
    await fs.copyFile(path.join(chromeDir(), profile, 'Favicons'), file);
    const { DatabaseSync } = require('node:sqlite');
    db = new DatabaseSync(file);
    const find = db.prepare(`SELECT b.image_data AS data FROM icon_mapping m JOIN favicon_bitmaps b ON b.icon_id = m.icon_id
      WHERE m.page_url = ? AND b.image_data IS NOT NULL ORDER BY ABS(b.width - 32) LIMIT 1`);
    const walk = (list) => {
      for (const n of list) {
        if (n.children) { walk(n.children); continue; }
        const data = find.get(n.url)?.data;
        if (data?.length) n.icon = `data:image/png;base64,${Buffer.from(data).toString('base64')}`;
      }
    };
    walk(trees.bar);
    walk(trees.other);
    walk(trees.mobile);
  } catch { /* без значков */ } finally {
    db?.close();
    await fs.rm(tmp, { recursive: true, force: true }).catch(() => {});
  }
}

async function bookmarks(profile) {
  if (!isProfile(profile)) return null;
  const trees = await readTrees(profile);
  if (trees) await addIcons(profile, trees);
  return trees;
}

module.exports = { profiles, bookmarks };
