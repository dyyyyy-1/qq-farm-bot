<script setup lang="ts">
/**
 * QQ 餐厅页。
 *
 * 只读分区：菜谱（研发进度）、工作（员工/偷师）、仓库（家具/布局）、装修（布局详情）。
 * 操作分区（ops）：菜品补货、到期订单结账、驱赶偷师客人、打扫/偷吃好友餐厅，
 * 与后台自动补货/自动结账共用同一套后端校验（POST /api/restaurant/op/:action）。
 */
import type { RestaurantView } from '@/stores/restaurant'
import { storeToRefs } from 'pinia'
import { computed, onMounted, ref, watch } from 'vue'
import RestaurantRecipePanel from '@/components/restaurant/RestaurantRecipePanel.vue'
import RestaurantWarehousePanel from '@/components/restaurant/RestaurantWarehousePanel.vue'
import RestaurantWorkPanel from '@/components/restaurant/RestaurantWorkPanel.vue'
import RestaurantDecorPanel from '@/components/restaurant/RestaurantDecorPanel.vue'
import RestaurantOpPanel from '@/components/restaurant/RestaurantOpPanel.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import SegmentedTabs from '@/components/ui/SegmentedTabs.vue'
import { useAccountStore } from '@/stores/account'
import { useRestaurantStore } from '@/stores/restaurant'

const accountStore = useAccountStore()
const restaurantStore = useRestaurantStore()
const { currentAccountId } = storeToRefs(accountStore)
const { restaurant, restaurantLoading, restaurantError, tabs, decorPlan, decorPlanLoading, decorPlanError } = storeToRefs(restaurantStore)

const view = ref<RestaurantView>('recipes')
const TAB_META: Array<{ value: RestaurantView, label: string, icon: string }> = [
  { value: 'recipes', label: '菜谱', icon: 'i-carbon-book' },
  { value: 'work', label: '工作', icon: 'i-carbon-user-multiple' },
  { value: 'warehouse', label: '仓库', icon: 'i-carbon-box' },
  { value: 'decor', label: '装修', icon: 'i-carbon-paint-brush' },
  { value: 'ops', label: '操作', icon: 'i-carbon-tools' },
]
const tabOptions = computed(() => TAB_META.map(tab => ({ ...tab })))
const activeTab = computed({
  get: () => view.value,
  set: (value: string | number) => { view.value = value as RestaurantView },
})

const profile = computed(() => restaurant.value?.restaurant?.profile || null)
const slots = computed(() => restaurant.value?.restaurant?.dishSlots || { mainSlots: [], sideSlots: [] })
const levelText = computed(() => (profile.value ? `Lv.${profile.value.level}` : '—'))

function loadRestaurant(force = false) {
  if (!currentAccountId.value)
    return
  void restaurantStore.fetchRestaurant(currentAccountId.value, force)
}
function loadTab(force = false) {
  if (!currentAccountId.value)
    return
  void restaurantStore.fetchTab(currentAccountId.value, view.value, {}, force)
}
function refreshAll() {
  loadRestaurant(true)
  loadTab(true)
}
/** 写操作完成后强制刷新主状态与相关页签（补货/结账会改变槽位余量、订单、家中学徒）。 */
function refreshAfterOperate() {
  loadRestaurant(true)
  if (view.value === 'ops') {
    void restaurantStore.fetchTab(currentAccountId.value, 'work', {}, true)
    return
  }
  loadTab(true)
}

watch(currentAccountId, () => {
  restaurantStore.reset()
  loadRestaurant()
  loadTab()
})
watch(view, () => {
  loadTab()
  // 操作页需要「家中偷师客人」列表来自工作接口
  if (view.value === 'ops' && currentAccountId.value)
    void restaurantStore.fetchTab(currentAccountId.value, 'work')
  // 装修页需要装修度规划（score + 商品 + 门槛表）
  if (view.value === 'decor' && currentAccountId.value)
    void restaurantStore.fetchDecorPlan(currentAccountId.value)
})
onMounted(() => {
  loadRestaurant()
  loadTab()
})
</script>

<template>
  <div class="min-w-0 space-y-4">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="flex min-w-0 items-center gap-3">
        <span class="inline-grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-orange-50 text-xl text-orange-600 dark:bg-orange-900/30 dark:text-orange-300">
          <span class="i-carbon-restaurant" />
        </span>
        <div class="min-w-0">
          <div class="truncate text-base text-gray-900 font-semibold dark:text-gray-100">
            {{ profile?.name || '我的餐厅' }}
          </div>
          <div class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
            <span>{{ levelText }}</span>
            <span v-if="restaurant?.restaurant?.status" class="ml-2">状态 {{ restaurant.restaurant.status }}</span>
            <span class="ml-2">只读预览</span>
          </div>
        </div>
      </div>
      <div class="flex items-center gap-2">
        <BaseButton variant="secondary" size="sm" :disabled="restaurantLoading" @click="refreshAll">
          刷新
        </BaseButton>
      </div>
    </div>

    <div v-if="restaurantError" class="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-700 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-300">
      {{ restaurantError }}
    </div>

    <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <div class="rounded-lg border border-gray-200 bg-white p-3 shadow-sm dark:border-gray-700 dark:bg-gray-800">
        <div class="text-xs text-gray-500 dark:text-gray-400">主菜槽</div>
        <div class="mt-1 text-sm text-gray-900 dark:text-gray-100">
          {{ (slots.mainSlots || []).filter((s: any) => s.unlocked).length }} / {{ (slots.mainSlots || []).length }}
        </div>
      </div>
      <div class="rounded-lg border border-gray-200 bg-white p-3 shadow-sm dark:border-gray-700 dark:bg-gray-800">
        <div class="text-xs text-gray-500 dark:text-gray-400">配菜槽</div>
        <div class="mt-1 text-sm text-gray-900 dark:text-gray-100">
          {{ (slots.sideSlots || []).filter((s: any) => s.unlocked).length }} / {{ (slots.sideSlots || []).length }}
        </div>
      </div>
      <div class="rounded-lg border border-gray-200 bg-white p-3 shadow-sm dark:border-gray-700 dark:bg-gray-800">
        <div class="text-xs text-gray-500 dark:text-gray-400">进行中订单</div>
        <div class="mt-1 text-sm text-gray-900 dark:text-gray-100">{{ (restaurant?.restaurant?.openOrders || []).length }}</div>
      </div>
      <div class="rounded-lg border border-gray-200 bg-white p-3 shadow-sm dark:border-gray-700 dark:bg-gray-800">
        <div class="text-xs text-gray-500 dark:text-gray-400">员工</div>
        <div class="mt-1 text-sm text-gray-900 dark:text-gray-100">{{ (restaurant?.restaurant?.staffs || []).length }}</div>
      </div>
    </div>

    <div class="flex flex-wrap items-center justify-between gap-3">
      <SegmentedTabs v-model="activeTab" :options="tabOptions" aria-label="餐厅只读分区" />
    </div>

    <RestaurantRecipePanel v-if="view === 'recipes'" :data="tabs.recipes.data" :loading="tabs.recipes.loading" :error="tabs.recipes.error" />
    <RestaurantWorkPanel v-else-if="view === 'work'" :data="tabs.work.data" :loading="tabs.work.loading" :error="tabs.work.error" />
    <RestaurantWarehousePanel v-else-if="view === 'warehouse'" :data="tabs.warehouse.data" :loading="tabs.warehouse.loading" :error="tabs.warehouse.error" />
    <RestaurantDecorPanel
      v-else-if="view === 'decor'"
      :data="tabs.decor.data"
      :loading="tabs.decor.loading"
      :error="tabs.decor.error"
      :decor-plan="decorPlan"
      :decor-plan-loading="decorPlanLoading"
      :decor-plan-error="decorPlanError"
      :account-id="currentAccountId"
      @reload="loadTab(true)"
      @plan-reload="currentAccountId && restaurantStore.fetchDecorPlan(currentAccountId, true)"
    />
    <RestaurantOpPanel
      v-else-if="view === 'ops'"
      :account-id="currentAccountId"
      :slots="slots"
      :learners="tabs.work.data?.hostLearners || []"
      @done="refreshAfterOperate"
    />
  </div>
</template>
