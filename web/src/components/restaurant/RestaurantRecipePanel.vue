<script setup lang="ts">
/**
 * 餐厅 · 菜谱（只读）：菜品研发进度一览。
 * 数据来自 GET /api/restaurant/recipes（GetAllRecipeProgress）。
 */
import { computed } from 'vue'

const props = defineProps<{ data: any | null, loading: boolean, error: string }>()

const RECIPE_STATE: Record<number, { label: string, tone: string }> = {
  0: { label: '未知', tone: 'text-gray-500' },
  1: { label: '可研发', tone: 'text-emerald-600 dark:text-emerald-400' },
  2: { label: '已掌握', tone: 'text-sky-600 dark:text-sky-400' },
  3: { label: '等级锁定', tone: 'text-amber-600 dark:text-amber-400' },
  4: { label: '研发中', tone: 'text-violet-600 dark:text-violet-400' },
}
const LEARN_SOURCE: Record<number, string> = {
  0: '', 1: '自研', 2: '偷师', 3: '初始', 4: '继承',
}

const rows = computed(() => {
  const recipes = props.data?.recipes || {}
  return Object.values(recipes).map((r: any) => ({
    ...r,
    state: RECIPE_STATE[Number(r.recipeState)] || RECIPE_STATE[0],
    learnLabel: LEARN_SOURCE[Number(r.learnSource)] || '',
  })).sort((a: any, b: any) => {
    const sa = Number(a.recipeState) === 1 ? 0 : Number(a.recipeState) === 4 ? 1 : 2
    const sb = Number(b.recipeState) === 1 ? 0 : Number(b.recipeState) === 4 ? 1 : 2
    return sa - sb || Number(a.dishId) - Number(b.dishId)
  })
})

const counts = computed(() => {
  const map: Record<string, number> = { total: rows.value.length }
  for (const r of rows.value) {
    const key = String(r.recipeState)
    map[key] = (map[key] || 0) + 1
  }
  return map
})

const restockText = computed(() => {
  const s = props.data?.settings
  if (!s) return '—'
  const p = (v: number) => `${(v / 100).toFixed(1)}%`
  return `补货阈值 ${p(s.restockThresholdPermyriad)} · 低库存 ${p(s.lowStockThresholdPermyriad)}`
})
</script>

<template>
  <div class="space-y-3">
    <div v-if="error" class="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-700 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-300">
      {{ error }}
    </div>
    <div v-else-if="loading && !data" class="border border-gray-200 rounded-lg border-dashed px-6 py-10 text-center text-sm text-gray-500 dark:border-gray-700">
      正在读取菜谱…
    </div>
    <div v-else-if="!rows.length" class="border border-gray-200 rounded-lg border-dashed px-6 py-10 text-center text-sm text-gray-500 dark:border-gray-700">
      暂无菜谱数据
    </div>
    <template v-else>
      <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-500 dark:text-gray-400">
        <span>菜系 {{ data?.cuisineName || data?.cuisineId || '—' }}</span>
        <span>{{ restockText }}</span>
        <span>可研发 {{ counts[1] || 0 }} · 研发中 {{ counts[4] || 0 }} · 已掌握 {{ counts[2] || 0 }} · 等级锁定 {{ counts[3] || 0 }}</span>
      </div>
      <div class="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        <div
          v-for="row in rows"
          :key="row.dishId"
          class="flex items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white px-3 py-2 shadow-sm dark:border-gray-700 dark:bg-gray-800"
        >
          <div class="flex min-w-0 items-center gap-2">
            <img v-if="row.image" :src="row.image" class="h-10 w-10 shrink-0 rounded-md object-cover" :alt="row.name || '菜品'" loading="lazy">
            <div class="min-w-0">
              <div class="truncate text-sm text-gray-900 font-medium dark:text-gray-100">
                {{ row.name || `菜品 ${row.dishId}` }}
              </div>
              <div class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
                <span v-if="row.learnLabel">来源：{{ row.learnLabel }}</span>
                <span v-if="row.proficiency" class="ml-2">熟练度 {{ row.proficiency }}</span>
                <span v-if="row.researchProgress?.endAtMs" class="ml-2">
                  研发中 · 至 {{ new Date(row.researchProgress.endAtMs).toLocaleString('zh-CN', { hour12: false }) }}
                </span>
                <span v-if="row.trialProgress?.canReveal" class="ml-2">可解锁配方</span>
              </div>
            </div>
          </div>
          <span class="shrink-0 text-xs font-medium" :class="row.state.tone">{{ row.state.label }}</span>
        </div>
      </div>
    </template>
  </div>
</template>
