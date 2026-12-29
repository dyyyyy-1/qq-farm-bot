<script setup lang="ts">
/**
 * 餐厅 · 仓库（只读）：已拥有的家具/皮肤库存与布局套装。
 * 数据来自 GET /api/restaurant/warehouse（GetBuildInventory / GetLayoutSet）。
 */
import { computed } from 'vue'

const props = defineProps<{ data: any | null, loading: boolean, error: string }>()
const emit = defineEmits<{ refresh: [] }>()

const furnitures = computed(() => props.data?.furnitures || [])
const goods = computed(() => props.data?.furnitureGoods || [])
const ownedMap = computed<Record<string, number>>(() => props.data?.ownedByFurnitureType || {})
const limitMap = computed<Record<string, number>>(() => props.data?.limitByFurnitureType || {})
const layoutSet = computed(() => props.data?.layoutSet || { activeLayoutId: 0, briefs: [], products: [], expansion: null })
const briefs = computed(() => layoutSet.value.briefs || [])
const time = (sec: number) => (sec ? new Date(sec * 1000).toLocaleString('zh-CN', { hour12: false }) : '—')
</script>

<template>
  <div class="space-y-4">
    <div v-if="error" class="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-700 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-300">
      {{ error }}
    </div>
    <div v-else-if="loading && !data" class="border border-gray-200 rounded-lg border-dashed px-6 py-10 text-center text-sm text-gray-500 dark:border-gray-700">
      正在读取仓库…
    </div>
    <template v-else>
      <section v-if="furnitures.length">
        <div class="mb-2 flex items-center justify-between text-sm text-gray-900 font-semibold dark:text-gray-100">
          <span>已放置家具</span>
          <span class="text-xs text-gray-500 font-normal dark:text-gray-400">{{ furnitures.length }} 件</span>
        </div>
        <div class="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <div v-for="f in furnitures" :key="f.instanceId" class="flex items-center gap-2 rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm shadow-sm dark:border-gray-700 dark:bg-gray-800">
            <img v-if="f.skinImage || f.image" :src="f.skinImage || f.image" class="h-9 w-9 shrink-0 rounded-md object-cover" :alt="f.name || '家具'" loading="lazy">
            <div class="min-w-0">
              <div class="truncate text-gray-900 font-medium dark:text-gray-100">{{ f.name || f.itemId }}</div>
              <div class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
                Lv.{{ f.level }}<template v-if="f.skinName"> · {{ f.skinName }}</template>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section>
        <div class="mb-2 flex items-center justify-between text-sm text-gray-900 font-semibold dark:text-gray-100">
          <span>家具图鉴（可购买家具）</span>
          <span class="text-xs text-gray-500 font-normal dark:text-gray-400">{{ goods.length }} 种 · 已购 {{ goods.filter((g: any) => g.owned).length }}</span>
        </div>
        <div v-if="!goods.length" class="border border-gray-200 rounded-lg border-dashed px-4 py-6 text-center text-sm text-gray-500 dark:border-gray-700">
          暂无家具商品
        </div>
        <div v-else class="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <div v-for="g in goods" :key="g.id" class="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm shadow-sm" :class="g.owned ? 'border-orange-300 bg-orange-50 dark:border-orange-700 dark:bg-orange-900/20' : 'border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800'">
            <img v-if="g.image" :src="g.image" class="h-10 w-10 shrink-0 rounded-md object-cover" :alt="g.name || '家具'" loading="lazy">
            <div class="min-w-0 flex-1">
              <div class="flex items-center justify-between gap-2">
                <span class="truncate text-gray-900 font-medium dark:text-gray-100">{{ g.name || `家具 ${g.itemId}` }}</span>
                <span v-if="g.owned" class="shrink-0 text-xs text-orange-600 dark:text-orange-300">已拥有</span>
                <span v-else-if="!g.unlocked" class="shrink-0 text-xs text-gray-400">未解锁</span>
              </div>
              <div class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">价格 {{ g.price }} · 限购 {{ g.limitCount }}</div>
            </div>
          </div>
        </div>
      </section>

      <section v-if="Object.keys(ownedMap).length">
        <div class="mb-2 text-sm text-gray-900 font-semibold dark:text-gray-100">拥有统计（按家具类型）</div>
        <div class="grid gap-2 sm:grid-cols-3 lg:grid-cols-5">
          <div v-for="(count, type) in ownedMap" :key="type" class="rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs text-gray-600 shadow-sm dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300">
            类型 {{ type }}：{{ count }} / {{ limitMap[type] ?? '—' }}
          </div>
        </div>
      </section>

      <section>
        <div class="mb-2 text-sm text-gray-900 font-semibold dark:text-gray-100">布局套装</div>
        <div v-if="!briefs.length" class="border border-gray-200 rounded-lg border-dashed px-4 py-6 text-center text-sm text-gray-500 dark:border-gray-700">
          暂无布局
        </div>
        <div v-else class="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          <div v-for="b in briefs" :key="b.layoutId" class="rounded-lg border px-3 py-2 text-sm shadow-sm" :class="b.active ? 'border-orange-300 bg-orange-50 dark:border-orange-700 dark:bg-orange-900/20' : 'border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800'">
            <div class="flex items-center justify-between gap-2">
              <span class="truncate text-gray-900 font-medium dark:text-gray-100">{{ b.name || `布局 ${b.layoutId}` }}</span>
              <span v-if="b.active" class="shrink-0 text-xs text-orange-600 dark:text-orange-300">使用中</span>
            </div>
            <div class="mt-1 text-xs text-gray-500 dark:text-gray-400">版本 {{ b.version }} · 保存于 {{ time(b.lastSaveAt) }}</div>
          </div>
        </div>
      </section>
    </template>
  </div>
</template>
