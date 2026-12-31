import type { Application, Request, Response } from 'express';
import type { AdminContext } from './context';
export {};

/**
 * QQ 餐厅接口：只读查询 + 手工操作。
 * 手工操作（补货/结账/驱逐偷师/打扫/偷吃）与后台自动补货、自动结账复用同一套后端动作与前置校验
 * （services/restaurant/actions.ts），路由层只做参数转发，不绕过任何限额或容量校验。
 */

const { getAccId } = require('./middleware');

function mountRestaurantRoutes(app: Application, ctx: AdminContext): void {
    const withAccount = (handler: (accountId: string, req: Request) => Promise<any>) => {
        return async (req: Request, res: Response) => {
            const accountId = getAccId(ctx, req);
            if (!accountId) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
            try {
                const data = await handler(accountId, req);
                return res.json({ ok: true, data });
            } catch (error: any) {
                const message = String(error?.message || error || '操作失败');
                const code = String(error?.code || 'RESTAURANT_FAILED');
                return res.json({ ok: false, error: message, errorMessage: message, errorCode: code });
            }
        };
    };

    app.get('/api/restaurant', withAccount((accountId: string) => ctx.provider.getRestaurantState(accountId)));
    app.get('/api/restaurant/visitor', withAccount((accountId: string, req: Request) => ctx.provider.getRestaurantVisitorView(accountId, String(req.query.hostGid || req.query.gid || ''))));
    app.get('/api/restaurant/recipes', withAccount((accountId: string) => ctx.provider.getRecipeProgress(accountId)));
    app.get('/api/restaurant/work', withAccount((accountId: string) => ctx.provider.getWorkOverview(accountId)));
    app.get('/api/restaurant/warehouse', withAccount((accountId: string) => ctx.provider.getWarehouseOverview(accountId)));
    app.get('/api/restaurant/layout', withAccount((accountId: string, req: Request) => ctx.provider.getLayoutDetail(accountId, req.query.layoutId === undefined ? undefined : String(req.query.layoutId))));
    app.get('/api/restaurant/decor-plan', withAccount((accountId: string) => ctx.provider.getDecorPlan(accountId)));

    // 写操作：补货报价（只读预览，不发送写 RPC）
    app.post('/api/restaurant/restock/quote', withAccount((accountId: string, req: Request) => ctx.provider.previewRestaurantRestock(accountId, req.body || {})));
    // 写操作：restock / checkout / evictLearner / cleanTrash / moochDish
    app.post('/api/restaurant/op/:action', withAccount((accountId: string, req: Request) => ctx.provider.operateRestaurant(accountId, String(req.params.action), req.body || {})));
}

module.exports = { mountRestaurantRoutes };
