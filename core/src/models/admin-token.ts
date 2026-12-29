export {};

/**
 * 后台登录 Token 持久化。
 *
 * 之前的实现把 token 只放在内存 Set 里：服务重启、改密码都会重新生成，
 * 于是「农场 Code 获取助手」每次都得回面板重新复制 token。
 * 这里把当前有效的 token 落到 data/admin-token.json，启动时读回，
 * 面板侧边栏显示的就是同一个 token，用来填助手。
 */

const fs = require('node:fs');
const crypto = require('node:crypto');
const { getDataFile, ensureDataDir } = require('../config/runtime-paths');

const TOKEN_FILE: string = getDataFile('admin-token.json');

interface StoredToken {
    token: string;
    createdAt: number;
    updatedAt: number;
}

function readStored(): StoredToken | null {
    try {
        if (!fs.existsSync(TOKEN_FILE)) return null;
        const raw = JSON.parse(fs.readFileSync(TOKEN_FILE, 'utf8'));
        const token = String(raw?.token || '').trim();
        if (!token) return null;
        return {
            token,
            createdAt: Number(raw.createdAt) || Date.now(),
            updatedAt: Number(raw.updatedAt) || Number(raw.createdAt) || Date.now(),
        };
    } catch {
        return null;
    }
}

function writeStored(token: string): StoredToken {
    ensureDataDir();
    const previous = readStored();
    const record: StoredToken = {
        token,
        createdAt: previous && previous.token === token ? previous.createdAt : Date.now(),
        updatedAt: Date.now(),
    };
    fs.writeFileSync(TOKEN_FILE, JSON.stringify(record, null, 2), 'utf8');
    return record;
}

function isValidTokenFormat(token: string): boolean {
    return /^[0-9a-f]{32,128}$/i.test(token);
}

/** 取当前持久化 token；不存在或损坏则生成一个新的并落盘。 */
function ensureToken(): string {
    const stored = readStored();
    if (stored && isValidTokenFormat(stored.token)) return stored.token;
    const token = crypto.randomBytes(24).toString('hex');
    writeStored(token);
    return token;
}

/** 重新生成并持久化（改密码时调用，使旧 token 失效）。 */
function rotateToken(): string {
    const token = crypto.randomBytes(24).toString('hex');
    writeStored(token);
    return token;
}

function getTokenInfo(): { token: string, createdAt: number, updatedAt: number } {
    const token = ensureToken();
    const stored = readStored();
    return { token, createdAt: stored?.createdAt || 0, updatedAt: stored?.updatedAt || 0 };
}

module.exports = { ensureToken, rotateToken, getTokenInfo, isValidTokenFormat };
