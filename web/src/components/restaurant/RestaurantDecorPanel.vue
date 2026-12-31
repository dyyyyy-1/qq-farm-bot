<script setup lang="ts">
/**
 * 餐厅 · 装修（只读渲染 + 装修度规划）：
 * - 2.5D 布局图（等距投影，数据来自 GET /api/restaurant/layout 的 map/zones/layout）
 * - 装修度规划（GET /api/restaurant/decor-plan）：离下一档还差多少、按性价比推荐买什么/摆什么
 * - 原家具列表（名称/等级/皮肤/坐标）
 */
import { computed, ref } from 'vue'
import RestaurantDecorMap from '@/components/restaurant/RestaurantDecorMap.vue'
import { useRestaurantStore } from '@/stores/restaurant'

const props = defineProps<{
  data: any | null
  loading: boolean
  error: string
  decorPlan?: any | null
  decorPlanLoading?: boolean
  decorPlanError?: string
  accountId?: string | number | null
}>()
const emit = defineEmits<{ reload: []; planReload: [] }>()
const store = useRestaurantStore()
const selectedId = ref<number | null>(null)
const editX = ref(0)
const editY = ref(0)
const editDir = ref(0)
const editZone = ref(0)
const editFeedback = ref('')
const editTone = ref<'ok' | 'error'>('ok')
const savingEdit = ref(false)
const selected = computed(() => furnitures.value.find((f: any) => f.instanceId === selectedId.value) || null)
const indoorBounds = computed(() => (props.data as any)?.indoorBounds || null)

function selectFurniture(f: any) {
  selectedId.value = f.instanceId
  const p = f.placement || {}
  editX.value = Number(p.positionX || 0)
  editY.value = Number(p.positionY || 0)
  editDir.value = Number(p.direction || 0)
  editZone.value = Number(p.zoneId || 0)
  editFeedback.value = ''
}
function feedback(text: string, tone: 'ok' | 'error' = 'ok') {
  editFeedback.value = text
  editTone.value = tone
}
async function saveMove() {
  if (!selected.value || !props.accountId)
    return
  savingEdit.value = true
  editFeedback.value = ''
  try {
    const data = await store.operate(String(props.accountId), 'moveFurniture', {
      instanceId: selected.value.instanceId,
      positionX: editX.value,
      positionY: editY.value,
      direction: editDir.value,
      zoneId: editZone.value,
    })
    const preview = data?.preview
    feedback(`已保存：${selected.value.name || selected.value.itemId} → (${editX.value},${editY.value})${preview ? `，装修度 ${preview.beforeTotal} → ${preview.afterTotal}` : ''}`, 'ok')
    emit('reload')
    emit('planReload')
  }
  catch (e: any) {
    feedback(String(e?.message || '保存失败'), 'error')
  }
  finally {
    savingEdit.value = false
  }
}
async function doUpgrade() {
  if (!selected.value || !props.accountId)
    return
  savingEdit.value = true
  editFeedback.value = ''
  try {
    const data = await store.operate(String(props.accountId), 'upgradeFurniture', { instanceId: selected.value.instanceId })
    feedback(`已升级 ${selected.value.name || ''} → Lv.${data?.nextLevel || '?'}`, 'ok')
    emit('reload')
    emit('planReload')
  }
  catch (e: any) {
    feedback(String(e?.message || '升级失败'), 'error')
  }
  finally {
    savingEdit.value = false
  }
}
async function doExpand() {
  if (!props.accountId)
    return
  savingEdit.value = true
  editFeedback.value = ''
  try {
    await store.operate(String(props.accountId), 'expandLayout', { xCells: 0, yCells: 1 })
    feedback('已扩容 1 格', 'ok')
    emit('reload')
  }
  catch (e: any) {
    feedback(String(e?.message || '扩容失败'), 'error')
  }
  finally {
    savingEdit.value = false
  }
}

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
      <RestaurantDecorMap v-if="map" :data="data" :map="map" :zones="zones" :selected-id="selectedId" @pick="selectFurniture" />

      <!-- P0-4/P0-5 编辑：选中家具后修改坐标/朝向并保存；可升级、可扩容 -->
      <section class="rounded-lg border border-gray-200 bg-white p-4 shadow-sm dark:border-gray-700 dark:bg-gray-800">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="text-sm text-gray-800 font-medium dark:text-gray-200">编辑家具</div>
          <div class="flex flex-wrap items-center gap-2">
            <button
              class="rounded-md border border-gray-300 px-2.5 py-1 text-xs disabled:opacity-50 dark:border-gray-600"
              :disabled="savingEdit || !props.accountId"
              @click="doExpand"
            >
              扩容 +1 格（垂直）
            </button>
          </div>
        </div>
        <p v-if="!selected" class="mt-2 text-xs text-gray-500 dark:text-gray-400">
          在布局图或下方列表点选一件家具，即可修改坐标/朝向（保存前会先让服务端算一次装修度变化，降分会被拦下）。
          <template v-if="indoorBounds">室内范围：x {{ indoorBounds.x }}..{{ indoorBounds.x + indoorBounds.cols }}，y {{ indoorBounds.y }}..{{ indoorBounds.y + indoorBounds.rows }}。</template>
        </p>
        <div v-else class="mt-3 space-y-2">
          <div class="flex flex-wrap items-center gap-2 text-xs text-gray-600 dark:text-gray-300">
            <span class="font-medium">{{ selected.name || selected.itemId }}</span>
            <span v-if="selected.furnitureType">· {{ selected.furnitureType }}</span>
            <span>· Lv.{{ selected.level }}</span>
            <span v-if="selected.gridWidth || selected.gridHeight">· {{ selected.gridWidth || 1 }}×{{ selected.gridHeight || 1 }}</span>
            <span v-if="selected.directionMask !== undefined">· 可用朝向 {{ selected.directionMask }}</span>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <label class="text-xs text-gray-500 dark:text-gray-400">X
              <input v-model.number="editX" type="number" class="ml-1 w-16 rounded-md border border-gray-200 px-2 py-1 text-xs dark:border-gray-700 dark:bg-gray-900">
            </label>
            <label class="text-xs text-gray-500 dark:text-gray-400">Y
              <input v-model.number="editY" type="number" class="ml-1 w-16 rounded-md border border-gray-200 px-2 py-1 text-xs dark:border-gray-700 dark:bg-gray-900">
            </label>
            <label class="text-xs text-gray-500 dark:text-gray-400">区域
              <input v-model.number="editZone" type="number" class="ml-1 w-16 rounded-md border border-gray-200 px-2 py-1 text-xs dark:border-gray-700 dark:bg-gray-900">
            </label>
            <label class="text-xs text-gray-500 dark:text-gray-400">朝向
              <select v-model.number="editDir" class="ml-1 rounded-md border border-gray-200 px-2 py-1 text-xs dark:border-gray-700 dark:bg-gray-900">
                <option :value="0">0</option>
                <option :value="1">1</option>
                <option :value="2">2</option>
                <option :value="3">3</option>
                <option :value="4">4</option>
                <option :value="8">8</option>
              </select>
            </label>
            <button
              class="rounded-md bg-orange-500 px-3 py-1.5 text-xs text-white font-medium disabled:opacity-50"
              :disabled="savingEdit || !props.accountId"
              @click="saveMove"
            >
              保存移动
            </button>
            <button
              class="rounded-md border border-gray-300 px-2.5 py-1 text-xs disabled:opacity-50 dark:border-gray-600"
              :disabled="savingEdit || !props.accountId"
              @click="doUpgrade"
            >
              升级 Lv.{{ (selected.level || 1) + 1 }}
            </button>
            <button class="text-xs text-gray-400 underline" @click="selectedId = null">取消选择</button>
          </div>
          <div
            v-if="editFeedback"
            class="rounded-md px-2 py-1 text-xs"
            :class="editTone === 'ok' ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/20 dark:text-emerald-300' : 'bg-amber-50 text-amber-700 dark:bg-amber-900/20 dark:text-amber-300'"
          >
            {{ editFeedback }}
          </div>
        </div>
      </section>

      <!-- 家具列表 -->
      <div class="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <div
          v-for="f in furnitures"
          :key="f.instanceId"
          class="flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm shadow-sm"
          :class="f.instanceId === selectedId
            ? 'border-orange-400 bg-orange-50 dark:border-orange-600 dark:bg-orange-900/20'
            : 'border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800'"
          @click="selectFurniture(f)"
        >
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
