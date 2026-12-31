<script setup lang="ts">
/**
 * 餐厅 · 装修（只读渲染 + 装修度规划）：
 * - 2.5D 布局图（等距投影，数据来自 GET /api/restaurant/layout 的 map/zones/layout）
 * - 装修度规划（GET /api/restaurant/decor-plan）：离下一档还差多少、按性价比推荐买什么/摆什么
 * - 原家具列表（名称/等级/皮肤/坐标）
 */
import { computed } from 'vue'
import RestaurantDecorMap from '@/components/restaurant/RestaurantDecorMap.vue'

const props = defineProps<{
  data: any | null
  loading: boolean
  error: string
  decorPlan?: any | null
  decorPlanLoading?: boolean
  decorPlanError?: string
}>()
const emit = defineEmits<{ reload: []; planReload: [] }>()

const layout = computed(() => props.data?.layout || null)
const furnitures = computed(() => layout.value?.furnitures || [])
const expansion = computed(() => props.data?.expansion || null)
const map = computed(() => props.data?.map || null)
const zones = computed(() => props.data?.zones || [])
const plan = computed(() => props.decorPlan?.plan || null)
const score = computed(() => props.decorPlan?.score || props.decorPlan?.plan?.current || null)

const currencyName = (id: number) => ({ 1034: '美食金币', 1001: '金币', 1002: '点券' } as Record<number, string>)[id] || `货币 ${id}`
const fmtNum = (v: any) => Number(v || 0).toLocaleString('zh-CN')

function scorePct() {
  const s = plan.value?.current
  if (!s || !s.nextDecorLevelScore)
    return 0
  return Math.max(0, Math.min(100, (s.totalScore / s.nextDecorLevelScore) * 100))
}
</script>

<template>
  <div class="space-y-4">
    <div v-if="error" class="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-700 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-300">
      {{ error }}
    </div>
    <div v-else-if="loading && !data" class="border border-gray-200 rounded-lg border-dashed px-6 py-10 text-center text-sm text-gray-500 dark:border-gray-700">
      正在读取装修…
    </div>
    <div v-else-if="!layout" class="border border-gray-200 rounded-lg border-dashed px-6 py-10 text-center text-sm text-gray-500 dark:border-gray-700">
      暂无布局数据
    </div>
    <template v-else>
      <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-500 dark:text-gray-400">
        <span>布局 {{ layout.name || layout.layoutId }}</span>
        <span v-if="expansion">扩建 {{ expansion.x }}×{{ expansion.y }}（共 {{ expansion.count }} 次）</span>
        <span>{{ furnitures.length }} 件家具</span>
        <button class="text-orange-600 underline disabled:opacity-50 dark:text-orange-300" :disabled="!!decorPlanLoading" @click="emit('planReload')">
          {{ decorPlanLoading ? '规划中…' : '刷新装修度规划' }}
        </button>
      </div>

      <!-- 装修度进度 -->
      <section v-if="plan" class="rounded-lg border border-gray-200 bg-white p-4 shadow-sm dark:border-gray-700 dark:bg-gray-800">
        <div class="flex flex-wrap items-end justify-between gap-2">
          <div>
            <div class="text-sm text-gray-800 font-medium dark:text-gray-200">
              装修度 Lv.{{ score?.decorLevel ?? '—' }}
              <span class="ml-2 text-xs text-gray-500 font-normal dark:text-gray-400">
                {{ fmtNum(score?.totalScore) }} / {{ fmtNum(score?.nextDecorLevelScore || '—') }}
              </span>
            </div>
            <div class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
              <span v-if="score?.furnitureScore !== undefined">家具 {{ fmtNum(score.furnitureScore) }}</span>
              <span v-if="score?.skinScore !== undefined" class="ml-2">皮肤 {{ fmtNum(score.skinScore) }}</span>
              <span class="ml-2">距下一档还差 {{ fmtNum(plan.current?.gap) }} 分</span>
            </div>
          </div>
          <div class="text-xs text-gray-500 dark:text-gray-400">
            <span v-if="plan.recommended?.length">
              推荐花费 {{ fmtNum(plan.recommendedCost) }} {{ currencyName(1034) }}，可得 {{ plan.recommendedGain }} 分
            </span>
          </div>
        </div>
        <div class="mt-2 h-2 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700">
          <div class="h-full rounded-full bg-orange-400" :style="{ width: `${scorePct()}%` }" />
        </div>
        <p v-if="plan.blockedReason" class="mt-2 text-xs text-amber-600 dark:text-amber-400">
          {{ plan.blockedReason }}
        </p>

        <!-- 推荐动作 -->
        <div v-if="plan.recommended?.length" class="mt-3">
          <div class="text-xs text-gray-600 font-medium dark:text-gray-300">
            推荐（按每点装修度花费从低到高）
          </div>
          <div class="mt-1 space-y-1">
            <div
              v-for="c in plan.recommended"
              :key="`${c.action}:${c.targetId}`"
              class="flex items-center justify-between gap-2 rounded-md border border-orange-200 bg-orange-50/60 px-2.5 py-1.5 text-xs dark:border-orange-800 dark:bg-orange-900/20"
            >
              <span class="min-w-0 truncate text-gray-800 dark:text-gray-200">{{ c.name }}（{{ c.action === 'buyFurniture' ? '购买家具' : c.action }}）</span>
              <span class="shrink-0 text-gray-600 dark:text-gray-400">
                +{{ c.scoreGain }} 分 · {{ fmtNum(c.cost) }} {{ currencyName(c.currencyId) }}
                <template v-if="c.costPerScore !== null"> · {{ c.costPerScore.toFixed(1) }}/分</template>
              </span>
            </div>
          </div>
        </div>

        <!-- 其余候选 -->
        <details v-if="plan.candidates?.length" class="mt-3 text-xs text-gray-500 dark:text-gray-400">
          <summary class="cursor-pointer select-none">全部候选（{{ plan.candidates.length }}）</summary>
          <div class="mt-1 max-h-56 space-y-1 overflow-auto pr-1">
            <div v-for="c in plan.candidates" :key="`${c.action}:${c.targetId}`" class="flex items-center justify-between gap-2">
              <span class="min-w-0 truncate">{{ c.name }}<span v-if="c.unconfirmed?.length" class="ml-1 text-amber-600" :title="c.unconfirmed.join('；')">⚠未确认</span></span>
              <span class="shrink-0">
                +{{ c.scoreGain }} 分 · {{ fmtNum(c.cost) }} {{ currencyName(c.currencyId) }}
                <template v-if="!c.affordable"> · <span class="text-gray-400">{{ c.reason || '不可执行' }}</span></template>
              </span>
            </div>
          </div>
        </details>
        <p v-if="plan.notes?.length" class="mt-2 text-xs text-gray-400 dark:text-gray-500">
          {{ plan.notes.join('；') }}
        </p>
      </section>
      <div v-else-if="decorPlanError" class="rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-700 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-300">
        {{ decorPlanError }}
      </div>

      <!-- 2.5D 布局图 -->
      <RestaurantDecorMap v-if="map" :data="data" :map="map" :zones="zones" />

      <!-- 家具列表 -->
      <div class="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <div v-for="f in furnitures" :key="f.instanceId" class="flex items-center gap-2 rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm shadow-sm dark:border-gray-700 dark:bg-gray-800">
          <img v-if="f.skin?.image || f.image" :src="f.skin?.image || f.image" class="h-9 w-9 shrink-0 rounded-md object-cover" :alt="f.name || '家具'" loading="lazy">
          <div class="min-w-0">
            <div class="truncate text-gray-900 font-medium dark:text-gray-100">{{ f.name || f.itemId }}</div>
            <div class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
              <template v-if="f.furnitureType">{{ f.furnitureType }} · </template>Lv.{{ f.level }}
              <template v-if="f.skin?.name"> · {{ f.skin.name }}</template>
              <template v-if="f.placement"> · 区域 {{ f.placement.zoneId }} ({{ f.placement.positionX }},{{ f.placement.positionY }})</template>
            </div>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>
