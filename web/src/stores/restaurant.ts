import { defineStore } from 'pinia'
import { ref } from 'vue'
import api from '@/api'

export type RestaurantView = 'recipes' | 'work' | 'warehouse' | 'decor' | 'ops'

export interface RestaurantTabState {
  loading: boolean
  loaded: boolean
  error: string
  data: any | null
}

const ENDPOINTS: Record<RestaurantView, string> = {
  recipes: '/api/restaurant/recipes',
  work: '/api/restaurant/work',
  warehouse: '/api/restaurant/warehouse',
  decor: '/api/restaurant/layout',
  ops: '/api/restaurant',
}

function emptyTab(): RestaurantTabState {
  return { loading: false, loaded: false, error: '', data: null }
}

/**
 * QQ 餐厅只读巡查 store（第一批：菜谱 / 工作 / 仓库 / 装修）。
 * 只读取，不提供任何写操作；每个页签独立拉取、独立缓存，可按需刷新。
 */
export const useRestaurantStore = defineStore('restaurant', () => {
  const restaurant = ref<any | null>(null)
  const restaurantLoading = ref(false)
  const restaurantLoaded = ref(false)
  const restaurantError = ref('')
  const decorPlan = ref<any | null>(null)
  const decorPlanLoading = ref(false)
  const decorPlanError = ref('')
  const tabs = ref<Record<RestaurantView, RestaurantTabState>>({
    recipes: emptyTab(),
    work: emptyTab(),
    warehouse: emptyTab(),
    decor: emptyTab(),
    ops: emptyTab(),
  })

  let restaurantSeq = 0
  const tabSeq: Record<RestaurantView, number> = { recipes: 0, work: 0, warehouse: 0, decor: 0, ops: 0 }

  function errorText(error: any, fallback: string): string {
    return String(error?.response?.data?.error || error?.response?.data?.errorMessage || error?.message || fallback)
  }

  async function fetchRestaurant(accountId: string, force = false): Promise<any | null> {
    if (!accountId)
      return null
    if (restaurantLoaded.value && !force && !restaurantError.value)
      return restaurant.value
    const seq = ++restaurantSeq
    restaurantLoading.value = true
    restaurantError.value = ''
    try {
      const { data } = await api.get('/api/restaurant', {
        headers: { 'x-account-id': accountId },
        skipErrorToast: true,
      } as any)
      if (seq !== restaurantSeq)
        return restaurant.value
      if (!data?.ok)
        throw new Error(String(data?.error || '读取餐厅状态失败'))
      restaurant.value = data.data || null
      restaurantLoaded.value = true
      return restaurant.value
    } catch (e: any) {
      if (seq === restaurantSeq) {
        restaurantError.value = errorText(e, '读取餐厅状态失败')
        restaurantLoaded.value = false
      }
      return null
    } finally {
      if (seq === restaurantSeq)
        restaurantLoading.value = false
    }
  }

  async function fetchTab(accountId: string, view: RestaurantView, params: Record<string, any> = {}, force = false): Promise<any | null> {
    if (!accountId)
      return null
    const tab = tabs.value[view]
    if (tab.loaded && !force && !tab.error && !Object.keys(params).length)
      return tab.data
    const seq = ++tabSeq[view]
    tab.loading = true
    tab.error = ''
    try {
      const { data } = await api.get(ENDPOINTS[view], {
        params,
        headers: { 'x-account-id': accountId },
        skipErrorToast: true,
      } as any)
      if (seq !== tabSeq[view])
        return tab.data
      if (!data?.ok)
        throw new Error(String(data?.error || '读取餐厅数据失败'))
      tab.data = data.data || null
      tab.loaded = true
      return tab.data
    } catch (e: any) {
      if (seq === tabSeq[view]) {
        tab.error = errorText(e, '读取餐厅数据失败')
        tab.loaded = false
      }
      return null
    } finally {
      if (seq === tabSeq[view])
        tab.loading = false
    }
  }

  /** 装修度规划（GET /api/restaurant/decor-plan）：读服务端 score + 背包 + 商品，纯计算 */
  async function fetchDecorPlan(accountId: string, force = false): Promise<any | null> {
    if (!accountId)
      return null
    if (decorPlan.value && !force && !decorPlanError.value)
      return decorPlan.value
    decorPlanLoading.value = true
    decorPlanError.value = ''
    try {
      const { data } = await api.get('/api/restaurant/decor-plan', {
        headers: { 'x-account-id': accountId },
        skipErrorToast: true,
      } as any)
      if (!data?.ok)
        throw new Error(String(data?.error || '读取装修度规划失败'))
      decorPlan.value = data.data || null
      return decorPlan.value
    } catch (e: any) {
      decorPlanError.value = errorText(e, '读取装修度规划失败')
      return null
    } finally {
      decorPlanLoading.value = false
    }
  }

  async function operate(accountId: string, action: string, body: Record<string, any> = {}): Promise<any> {
    if (!accountId)
      throw new Error('缺少账号')
    const { data } = await api.post(`/api/restaurant/op/${encodeURIComponent(action)}`, body, {
      headers: { 'x-account-id': accountId },
      skipErrorToast: true,
    } as any)
    if (!data?.ok)
      throw new Error(String(data?.error || data?.errorMessage || '餐厅操作失败'))
    return data.data || {}
  }

  function reset() {
    restaurantSeq += 1
    restaurant.value = null
    restaurantLoaded.value = false
    restaurantLoading.value = false
    restaurantError.value = ''
    decorPlan.value = null
    decorPlanLoading.value = false
    decorPlanError.value = ''
    for (const view of Object.keys(tabs.value) as RestaurantView[]) {
      tabSeq[view] += 1
      tabs.value[view] = emptyTab()
    }
  }

  return {
    restaurant,
    restaurantLoading,
    restaurantLoaded,
    restaurantError,
    tabs,
    decorPlan,
    decorPlanLoading,
    decorPlanError,
    fetchRestaurant,
    fetchDecorPlan,
    fetchTab,
    operate,
    reset,
  }
})
