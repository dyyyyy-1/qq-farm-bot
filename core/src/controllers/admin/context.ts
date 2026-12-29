import type { Application } from 'express';
import type { Server } from 'node:http';
import type { Server as SocketIOServer } from 'socket.io';
export {};

/**
 * AdminContext factory
 * Creates and holds all shared state for the admin server.
 */

export interface AdminContext {
    tokens: Set<string>;
    app: Application | null;
    server: Server | null;
    io: SocketIOServer | null;
    provider: any;
}

function createAdminContext(dataProvider: any): AdminContext {
    const tokens = new Set<string>();
    // 后台登录 Token 持久化：重启服务/改密码后用一个固定的 token，助手不用每次重新填。
    try {
        const adminTokenStore = require('../../models/admin-token');
        const persistent = adminTokenStore.ensureToken();
        tokens.add(persistent);
        console.log('[管理员] 后台登录 Token 已从 data/admin-token.json 加载');
    } catch (error: any) {
        console.warn('[管理员] 后台登录 Token 持久化加载失败，使用内存 token:', error?.message || error);
    }
    return {
        tokens,
        app: null,
        server: null,
        io: null,
        provider: dataProvider,
    };
}

module.exports = { createAdminContext };
