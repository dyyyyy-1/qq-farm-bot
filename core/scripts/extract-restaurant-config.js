#!/usr/bin/env node
/**
 * 提取 QQ 餐厅官方配置表与图片（离线、可复现）。
 *
 * 数据来源（全部只读，不修改 QQ 容器缓存）：
 * - 配置表：rstRes 远程 bundle 里的 TextAsset（RSTRestaurantDish / RSTRestaurantIngredient /
 *   RSTRestaurantFurniture / RSTRestaurantFurnitureSkin / RSTRestaurantCuisine / RSTItemInfo），
 *   内容为 base64 + XOR（key = InitGlobal.decryptKey，见 game.js）。本地命中 gamecaches 时直接解密；
 *   未命中时按 bundle config 的 uuid/version 拼 CDN URL 下载后解密。
 * - 图片：按 bundle config 的路径表把菜谱 icon（food bundle `texure/<dish.icon>`）、
 *   食材 icon（ingredient.bundle_name + ingredient.icon）、家具 icon（furniture bundle `icon/<skinId>`）
 *   解析到 native PNG 的 CDN URL，下载到 web/public/restaurant/assets/。
 *
 * 产物：
 * - core/src/gameConfig/restaurant/RestaurantConfig.json   （菜品/食材/家具/菜系名称与图标路径）
 * - core/src/gameConfig/restaurant/restaurant-assets.json  （sha256 素材清单）
 * - web/public/restaurant/assets/*.png                     （图标文件，文件名即前端契约）
 *
 * 用法：
 *   node scripts/extract-restaurant-config.js
 *   可选 --no-images 只重建配置表不下载图片；--force 重新下载已存在图片。
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const KEY = 'NQF_SHANGXIANDAMAI_#2026_SECURE';
const SERVER = 'https://cdn-resource.nqf.qq.com/release/remote';
const UUID_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const UUID_VALUES = Object.fromEntries([...UUID_CHARS].map((c, i) => [c, i]));
const HEX = '0123456789abcdef';
const TABLES = ['RSTRestaurantDish', 'RSTRestaurantIngredient', 'RSTRestaurantFurniture', 'RSTRestaurantFurnitureSkin', 'RSTRestaurantCuisine', 'RSTItemInfo',
    // 装修（P0）：地图/区域/等级门槛/覆盖规则/布局方案
    'RSTRestaurantMap', 'RSTRestaurantZone', 'RSTRestaurantLevel', 'RSTRestaurantLayoutScheme',
    'RSTRestaurantFurnitureOverlap', 'RSTRestaurantFurnitureLevelNeed', 'RSTRestaurantFurnitureLevel'];

function parseArgs(argv) {
    return { noImages: argv.includes('--no-images'), force: argv.includes('--force') };
}

function defaultFsRoot() {
    return path.join(os.homedir(), 'AppData', 'Roaming', 'QQEX', 'miniapp', 'fs');
}

function defaultSrcRoot() {
    return path.join(os.homedir(), 'AppData', 'Roaming', 'QQEX', 'miniapp', 'temps', 'miniapp_src');
}

function decodeUuid(value) {
    const bare = String(value || '').split('@')[0];
    if (/^[0-9a-f-]{36}$/i.test(bare)) return bare;
    if (bare.length !== 22) return bare;
    const template = 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx'.split('');
    const slots = template.map((c, i) => (c === 'x' ? i : -1)).filter(i => i >= 0);
    template[0] = bare[0];
    template[1] = bare[1];
    let s = 2;
    for (let i = 2; i < bare.length; i += 2) {
        const l = UUID_VALUES[bare[i]];
        const r = UUID_VALUES[bare[i + 1]];
        if (l == null || r == null) return bare;
        template[slots[s++]] = HEX[l >> 2];
        template[slots[s++]] = HEX[((l & 3) << 2) | (r >> 4)];
        template[slots[s++]] = HEX[r & 15];
    }
    return template.join('');
}

/** 找到最新完整源码目录（按 tsdk/tsdk.wasm 修改时间）。 */
function findLatestSource() {
    const root = defaultSrcRoot();
    const dirs = fs.readdirSync(root).filter(d => d.startsWith('1112386029_3_'));
    const candidates = dirs.map(d => path.join(root, d))
        .filter(d => fs.existsSync(path.join(d, 'game.js')))
        .sort((a, b) => fs.statSync(path.join(b, 'game.js')).mtimeMs - fs.statSync(path.join(a, 'game.js')).mtimeMs);
    if (!candidates.length) throw new Error('未找到 QQ 农场源码目录');
    return candidates[0];
}

/** 读取所有 gamecaches 账号目录里的 cacheList.json（多账号），构建缓存索引。 */
function loadCaches() {
    const fsRoot = defaultFsRoot();
    const accounts = fs.existsSync(fsRoot) ? fs.readdirSync(fsRoot).filter(d => fs.existsSync(path.join(fsRoot, d, '1112386029', 'usr', 'gamecaches'))) : [];
    const result = { cacheFiles: new Map(), cacheList: {}, root: null };
    for (const account of accounts) {
        const root = path.join(fsRoot, account, '1112386029', 'usr', 'gamecaches');
        const cacheListPath = path.join(root, 'cacheList.json');
        if (!fs.existsSync(cacheListPath)) continue;
        const cacheList = JSON.parse(fs.readFileSync(cacheListPath, 'utf8'));
        if (!result.root) result.root = root;
        for (const [url, info] of Object.entries(cacheList.files || {})) {
            const file = info.url.replace('qqfile://usr/gamecaches/', '');
            result.cacheFiles.set(url, path.join(root, file));
        }
    }
    return result;
}

function sha256File(file) {
    return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

async function fetchBuffer(url) {
    const response = await fetch(url, { signal: AbortSignal.timeout(90000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}: ${url}`);
    return Buffer.from(await response.arrayBuffer());
}

/** 按 bundle config 解析 native PNG 的 CDN URL。 */
function makeResolver(cache) {
    const configs = new Map();
    for (const [url, file] of cache.cacheFiles) {
        const m = url.match(/remote\/([^/]+)\/config\.[0-9a-f]+\.json$/);
        if (!m) continue;
        try {
            configs.set(m[1], { file, config: JSON.parse(fs.readFileSync(file, 'utf8')) });
        } catch { /* 忽略损坏的 config */ }
    }
    function versionHash(cfg, kind, index) {
        const versions = cfg.versions?.[kind] || [];
        for (let offset = 0; offset < versions.length; offset += 2) {
            if (Number(versions[offset]) === Number(index)) return versions[offset + 1];
        }
        return null;
    }
    return function resolveNativeUrl(bundle, assetPath) {
        const entry = configs.get(bundle);
        if (!entry || !assetPath) return null;
        const { config } = entry;
        const paths = config.paths || {};
        const candidates = [
            assetPath,
            `${assetPath}/texture`,
            `${assetPath}/spriteFrame`,
            assetPath.replace(/\/spriteFrame$/, '/texture'),
            assetPath.replace(/\/spriteFrame$/, ''),
        ];
        for (const cand of candidates) {
            const hit = Object.entries(paths).find(([, v]) => v?.[0] === cand);
            if (!hit) continue;
            const idx = hit[0];
            const base = cand.replace(/\/(texture|spriteFrame)$/, '');
            let baseIdx = idx;
            const baseHit = Object.entries(paths).find(([, v]) => v?.[0] === base);
            if (baseHit) baseIdx = baseHit[0];
            const uuid = decodeUuid(config.uuids[Number(baseIdx)]);
            const hash = versionHash(config, 'native', baseIdx) || versionHash(config, 'native', idx);
            if (uuid && hash) return `${SERVER}/${bundle}/native/${uuid.slice(0, 2)}/${uuid}.${hash}.png`;
        }
        return null;
    };
}

function decryptConfigText(text) {
    const buf = Buffer.from(text, 'base64');
    const key = Buffer.from(KEY, 'utf8');
    const out = Buffer.alloc(buf.length);
    for (let i = 0; i < buf.length; i++) out[i] = buf[i] ^ key[i % key.length];
    return out.toString('utf8');
}

/** 从本地缓存或 CDN 读取并解密指定名字的配置表。 */
async function loadTables(cache) {
    const tables = {};
    const pending = new Set(TABLES);
    // 1) 本地缓存：扫所有 import json，找 TextAsset 名字命中
    for (const [url, file] of cache.cacheFiles) {
        if (!pending.size) break;
        if (!/\/import\/[0-9a-f]{2}\/[0-9a-f-]{36}.*\.json$/.test(url)) continue;
        if (!url.includes('/rstRes/')) continue;
        let json;
        try { json = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { continue; }
        const name = Array.isArray(json) ? json?.[5]?.[0]?.[1] : null;
        if (!name || !pending.has(name)) continue;
        const text = json?.[5]?.[0]?.[2];
        if (!text) continue;
        tables[name] = JSON.parse(decryptConfigText(text));
        pending.delete(name);
    }
    // 2) CDN 回落：按 rstRes bundle config 的路径表找 rstconfig/<name>
    if (pending.size) {
        const rstConfigEntry = [...cache.cacheFiles].find(([url]) => /remote\/rstRes\/config\.[0-9a-f]+\.json$/.test(url));
        if (!rstConfigEntry) throw new Error('缺少 rstRes bundle config，无法从 CDN 读取配置表');
        const cfg = JSON.parse(fs.readFileSync(rstConfigEntry[1], 'utf8'));
        for (const [idx, val] of Object.entries(cfg.paths || {})) {
            const assetPath = val?.[0];
            if (!assetPath || !assetPath.startsWith('rstconfig/')) continue;
            const name = assetPath.slice('rstconfig/'.length);
            if (!pending.has(name)) continue;
            const base = assetPath;
            const baseHit = Object.entries(cfg.paths).find(([, v]) => v?.[0] === base);
            const uuid = decodeUuid(cfg.uuids[Number((baseHit || [idx])[0])]);
            const versions = cfg.versions?.import || [];
            let hash = null;
            for (let o = 0; o < versions.length; o += 2) if (Number(versions[o]) === Number((baseHit || [idx])[0])) hash = versions[o + 1];
            if (!uuid || !hash) continue;
            const url = `${SERVER}/rstRes/import/${uuid.slice(0, 2)}/${uuid}.${hash}.json`;
            const json = JSON.parse((await fetchBuffer(url)).toString('utf8'));
            const text = json?.[5]?.[0]?.[2];
            if (!text) continue;
            tables[name] = JSON.parse(decryptConfigText(text));
            pending.delete(name);
        }
    }
    if (pending.size) throw new Error(`以下配置表未能获取：${[...pending].join(', ')}`);
    return tables;
}

function parsePrice(sells) {
    const [first] = String(sells || '').split(';');
    if (!first) return 0;
    const [, price] = first.split(':');
    return Number(price) || 0;
}

async function main() {
    const args = parseArgs(process.argv.slice(2));
    const source = findLatestSource();
    const cache = loadCaches();
    const tables = await loadTables(cache);
    const resolveNativeUrl = makeResolver(cache);

    const repo = path.resolve(__dirname, '../..');
    const configDir = path.join(__dirname, '../src/gameConfig/restaurant');
    const assetsDir = path.join(repo, 'web/public/restaurant/assets');
    fs.mkdirSync(configDir, { recursive: true });
    fs.mkdirSync(assetsDir, { recursive: true });

    const images = []; // { file, kind, id, path, url, sha256 }
    const failed = [];
    const nameOfFile = file => path.join(assetsDir, file);

    async function ensureImage(file, url, meta) {
        if (!url) { failed.push({ ...meta, reason: 'no url' }); return ''; }
        const target = path.join(assetsDir, file);
        let sha256;
        if (!args.noImages) {
            if (args.force || !fs.existsSync(target)) {
                try {
                    fs.writeFileSync(target, await fetchBuffer(url));
                } catch (e) {
                    failed.push({ ...meta, url, reason: e.message });
                    return '';
                }
            }
            sha256 = sha256File(target);
        } else {
            sha256 = fs.existsSync(target) ? sha256File(target) : '';
        }
        images.push({ file, ...meta, url, sha256 });
        return `/restaurant/assets/${file}`;
    }

    // 菜品
    const dishes = [];
    for (const row of tables.RSTRestaurantDish) {
        const id = Number(row.dish_id);
        const file = `dish_${id}.png`;
        const url = resolveNativeUrl('food', `texure/${row.icon}`);
        const image = await ensureImage(file, url, { kind: 'dish', id });
        dishes.push({
            id, name: row.name, type: row.dish_type, cuisineId: Number(row.cuisine_id),
            exp: Number(row.exp) || 0, sellPrice: parsePrice(row.sell_price),
            description: row.description || '',
            icon: row.icon || '', image,
        });
    }

    // 食材
    const ingredients = [];
    for (const row of tables.RSTRestaurantIngredient) {
        const id = Number(row.ingredient_id);
        const file = `ingredient_${id}.png`;
        const url = resolveNativeUrl(row.bundle_name, row.icon);
        const image = await ensureImage(file, url, { kind: 'ingredient', id });
        ingredients.push({ id, name: row.name, type: row.type, image });
    }

    // 菜系
    const cuisines = tables.RSTRestaurantCuisine.map(row => ({ id: Number(row.cuisine_id), name: row.name }));

    // 家具（家具编号 + 皮肤编号）；家具物品本身的名字/图标来自 RSTItemInfo
    const itemById = new Map((tables.RSTItemInfo || []).map(r => [Number(r.id), r]));
    const furnitures = [];
    for (const row of tables.RSTRestaurantFurniture) {
        const id = Number(row.id);
        const item = itemById.get(id);
        furnitures.push({
            id,
            type: row.furniture_type,
            score: Number(row.score) || 0,
            width: Number(row.grid_size?.width) || 1,
            height: Number(row.grid_size?.height) || 1,
            name: item?.name || '',
            icon: item?.icon_res || '',
            placeLayer: Number(row.place_layer) || 0,
            defaultDirection: row.default_direction || '',
            directionMask: Number(row.direction_mask) || 0,
            stateMap: row.stateMap || '',
            canDrag: row.canDrag !== false,
            isNormal: !!row.isNoraml,
        });
    }
    const furnitureSkins = [];
    for (const row of tables.RSTRestaurantFurnitureSkin) {
        const id = Number(row.id);
        const file = `furniture_${id}.png`;
        const url = resolveNativeUrl('furniture', `icon/${id}`);
        const image = await ensureImage(file, url, { kind: 'furnitureSkin', id });
        furnitureSkins.push({ id, furnitureId: Number(row.furniture_id), image });
    }

    // 物品表（前端用到的家具物品名/图标：type 205/207 的餐厅家具）
    const items = {};
    for (const row of tables.RSTItemInfo || []) {
        const type = Number(row.type);
        if (type !== 205 && type !== 207) continue;
        const id = Number(row.id);
        const file = `item_${id}.png`;
        const url = row.bundle_name && row.icon_res ? resolveNativeUrl(row.bundle_name, row.icon_res) : null;
        const image = await ensureImage(file, url, { kind: 'item', id });
        items[id] = { name: row.name, icon: row.icon_res || '', image };
    }

    const config = {
        source: { client: path.basename(source), extractedAt: new Date().toISOString() },
        dishes, ingredients, cuisines, furnitures, furnitureSkins, items,
        // 装修（P0）：地图投影参数、区域、等级门槛、布局方案、覆盖规则、家具等级
        map: (tables.RSTRestaurantMap || [])[0] || null,
        zones: (tables.RSTRestaurantZone || []).map(z => ({
            id: Number(z.id), name: z.name || '',
            allowedFurnitureTypes: String(z.allowed_furniture_types || '').split(';').filter(Boolean).map(Number),
            allowedDirection: Number(z.allowed_direction) || 0,
        })),
        levels: tables.RSTRestaurantLevel || [],
        layoutSchemes: tables.RSTRestaurantLayoutScheme || [],
        furnitureOverlap: tables.RSTRestaurantFurnitureOverlap || [],
        furnitureLevelNeed: tables.RSTRestaurantFurnitureLevelNeed || [],
        furnitureLevels: tables.RSTRestaurantFurnitureLevel || [],
    };
    fs.writeFileSync(path.join(configDir, 'RestaurantConfig.json'), JSON.stringify(config, null, 1), 'utf8');
    fs.writeFileSync(path.join(configDir, 'restaurant-assets.json'), JSON.stringify(images, null, 1), 'utf8');
    fs.writeFileSync(path.join(repo, 'web/public/restaurant/assets.json'), JSON.stringify(images, null, 1), 'utf8');

    console.log(JSON.stringify({
        dishes: dishes.length,
        ingredients: ingredients.length,
        cuisines: cuisines.length,
        furnitures: furnitures.length,
        furnitureSkins: furnitureSkins.length,
        items: Object.keys(items).length,
        images: images.length,
        failed: failed.length,
    }));
    if (failed.length) console.log('failed sample:', JSON.stringify(failed.slice(0, 10)));
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
