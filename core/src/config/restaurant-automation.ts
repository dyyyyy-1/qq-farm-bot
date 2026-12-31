export {};

/**
 * QQ 餐厅自动化默认配置（并入 DEFAULT_ACCOUNT_CONFIG.automation，见 config/account-config-rules.ts）。
 * 与牧场一样保守默认：所有改动账号状态的餐厅动作默认关闭。
 */
export const RESTAURANT_AUTOMATION_DEFAULTS = {
    // 餐厅总开关（暂停/恢复全部餐厅自动动作，不修改子开关）
    restaurant_enabled: true,
    // 自动补货：把已上架且未满的菜品槽位补到容量上限（RestockDish）。
    restaurant_auto_restock: false,
    // 自动结账：对到期的 open_orders 发 ProcessOrders（接单 + 加速 + 收银）。
    restaurant_auto_checkout: false,
    // 自动摆放：把已拥有但未摆放的家具放到室内空位（保守策略，默认关；只为拿家具分）。
    restaurant_auto_layout: false,
    // 巡查间隔（分钟），最小 5。
    restaurant_check_minutes: 10 as number,
};

export const RESTAURANT_AUTOMATION_KEYS = Object.keys(RESTAURANT_AUTOMATION_DEFAULTS);

/** 归一化餐厅相关的自动配置值（布尔开关 / 数值间隔）。 */
export function normalizeRestaurantSetting(key: string, value: unknown): unknown {
    if (key === 'restaurant_check_minutes') {
        const n = Math.floor(Number(value));
        return Number.isFinite(n) && n > 0 ? Math.max(5, Math.min(1440, n)) : RESTAURANT_AUTOMATION_DEFAULTS.restaurant_check_minutes;
    }
    return !!value;
}

/** 餐厅自动动作是否处于可执行状态（总开关开 + 对应动作开）。 */
export function isRestaurantActionActive(automation: any, action: 'restock' | 'checkout' | 'layout'): boolean {
    if (!automation || automation.restaurant_enabled === false) return false;
    if (action === 'restock') return !!automation.restaurant_auto_restock;
    if (action === 'checkout') return !!automation.restaurant_auto_checkout;
    if (action === 'layout') return !!automation.restaurant_auto_layout;
    return false;
}
