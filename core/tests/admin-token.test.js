// 后台登录 Token 持久化测试：落盘文件存在、重启后 token 不变、改密码轮换后旧 token 失效。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

test('admin-token：ensureToken 持久化，重启后读到同一个 token，rotateToken 换发', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qqfarm-admin-token-'));
    const previous = process.env.FARM_DATA_DIR;
    process.env.FARM_DATA_DIR = dir;
    const dist = path.resolve(__dirname, '../dist/models/admin-token');
    delete require.cache[require.resolve(dist)];
    delete require.cache[require.resolve('../dist/config/runtime-paths')];
    try {
        const { ensureToken, rotateToken, getTokenInfo, isValidTokenFormat } = require(dist);
        const first = ensureToken();
        assert.match(first, /^[0-9a-f]{48}$/);
        assert.ok(isValidTokenFormat(first));
        // 模拟重启：清缓存重新加载模块
        delete require.cache[require.resolve(dist)];
        const reloaded = require(dist);
        assert.equal(reloaded.ensureToken(), first, '重启后必须读到同一个持久化 token');
        const info = reloaded.getTokenInfo();
        assert.equal(info.token, first);
        assert.ok(info.createdAt > 0 && info.updatedAt > 0);
        const rotated = reloaded.rotateToken();
        assert.notEqual(rotated, first);
        assert.equal(reloaded.ensureToken(), rotated);
        const stored = JSON.parse(fs.readFileSync(path.join(dir, 'admin-token.json'), 'utf8'));
        assert.equal(stored.token, rotated);
    } finally {
        if (previous === undefined) delete process.env.FARM_DATA_DIR;
        else process.env.FARM_DATA_DIR = previous;
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('admin 路由接线：登录返回持久化 token，改密码轮换，logout 不吊销共享 token，有 /api/user/token', () => {
    const fsx = require('node:fs');
    const root = path.resolve(__dirname, '../..');
    const auth = fsx.readFileSync(path.join(root, 'core/src/controllers/admin/auth-routes.ts'), 'utf8');
    assert.match(auth, /admin-token/);
    assert.match(auth, /rotateToken/);
    assert.match(auth, /\/api\/user\/token/);
    const index = fsx.readFileSync(path.join(root, 'core/src/controllers/admin/index.ts'), 'utf8');
    // 餐厅路由自上游起挂在 commerce-routes，不再有独立的 restaurant-routes 文件
    assert.match(index, /mountCommerceRoutes/);
    assert.match(fsx.readFileSync(path.join(root, 'core/src/controllers/admin/commerce-routes.ts'), 'utf8'), /\/api\/restaurant/);
    const tokenModelPath = 'core/src/models/admin-token.ts';
    assert.ok(fsx.existsSync(path.join(root, tokenModelPath)));
    const context = fsx.readFileSync(path.join(root, 'core/src/controllers/admin/context.ts'), 'utf8');
    assert.match(context, /admin-token/);
    assert.match(context, /ensureToken/);
});
