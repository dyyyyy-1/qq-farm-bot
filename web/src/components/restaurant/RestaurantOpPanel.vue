<script setup lang="ts">
/**
 * 餐厅 · 操作面板：把餐厅的写操作集中在一个区块。
 * - 菜品槽位：逐个补货（RestockDish，数量默认补到容量上限，可改）
 * - 订单：对到期订单结账（ProcessOrders，接单→加速→收银由服务端一次完成）
 * - 偷师客人：驱逐（PreviewEvictLearner + EvictLearner）
 * - 好友餐厅：输入 GID 后打扫垃圾 / 偷吃
 * 所有操作走 POST /api/restaurant/op/:action，与后台自动补货/自动结账复用同一后端校验。
 */
import { useRestaurantStore } from '@/stores/restaurant'
import { ref } from 'vue'

/** 当前可驱逐的偷师客人（来自 GET /api/restaurant/work → 工作页签的宿主学习者列表）。 */
const props = defineProps<{
  accountId: string | number | null
  slots: { mainSlots: any[], sideSlots: any[] }
  learners: any[]
}>()
const emit = defineEmits<{ (e: 'done'): void }>()
const store = useRestaurantStore()

const busy = ref('')
const feedback = ref('')
const feedbackTone = ref<'ok' | 'error'>('ok')
const restockCounts = ref<Record<number, number>>({})
const hostGid = ref('')

const DONE_NAME: Record<string, string> = {
  restock: '补货',
  checkout: '结账',
  evictLearner: '驱逐偷师客人',
  cleanTrash: '打扫好友餐厅',
  moochDish: '偷吃好友餐厅',
}

function setFeedback(text: string, tone: 'ok' | 'error' = 'ok') {
  feedback.value = text
  feedbackTone.value = tone
}

function slotTypeLabel(t: number) {
  return Number(t) === 2 ? '配菜' : '主菜'
}

function slotLabel(s: any) {
  return `${Number(s.slotId)} · ${slotTypeLabel(s.slotType)}`
}

function needOf(s: any) {
  return Math.max(0, Number(s.capacity || 0) - Number(s.remaining || 0))
}

function countFor(s: any) {
  const v = restockCounts.value[Number(s.slotId)]
  return v === undefined || v === null || Number.isNaN(Number(v)) ? needOf(s) : Number(v)
}

async function callOp(action: string, body: Record<string, any>, okText: (data: any) => string) {
  if (!props.accountId)
    return
  if (busy.value)
    return
  busy.value = action
  feedback.value = ''
  try {
    const data = await store.operate(String(props.accountId), action, { ...body })
    setFeedback(okText(data || {}), 'ok')
    emit('done')
  }
  catch (e: any) {
    setFeedback(String(e?.message || `${DONE_NAME[action] || '操作'}失败`), 'error')
  }
  finally {
    busy.value = ''
  }
}

function restockSlot(s: any) {
  const count = countFor(s)
  if (!Number.isFinite(count) || count <= 0) {
    setFeedback('补货数量必须大于 0', 'error')
    return
  }
  if (count > needOf(s)) {
    setFeedback(`超过剩余容量（最多 ${needOf(s)}）`, 'error')
    return
  }
  void callOp('restock', { slotId: s.slotId, dishId: s.dishId, count }, d => `槽位 ${s.slotId} 补货 ${d.restocked ? '成功' : '完成'}`)
}

function restockAll() {
  const targets = restockable()
  if (!targets.length) {
    setFeedback('没有未满的已解锁槽位', 'error')
    return
  }
  void callOp('restock', {}, d => `已补货 ${d.restocked || 0} 个槽位`)
}

function checkout() {
  void callOp('checkout', {}, d => d.processed
    ? `接单 ${d.accepted?.length || 0}，收银 ${d.receipts?.length || 0}${d.rejected?.length || d.rejectedCheckouts?.length ? '（部分被拒）' : ''}`
    : '没有到期订单')
}

function evict(learner: any) {
  void callOp('evictLearner', { learnerGid: learner.learnerGid, dispatchId: learner.dispatchId }, () => `已驱逐 ${learner.profile?.name || learner.learnerGid}`)
}

function withGid(action: 'cleanTrash' | 'moochDish') {
  const gid = hostGid.value.trim()
  if (!/^\d+$/.test(gid) || gid === '0') {
    setFeedback('请先输入好友 GID', 'error')
    return
  }
  void callOp(action, { hostGid: gid }, d => action === 'cleanTrash'
    ? `打扫完成，清理 ${d.cleanedCount || 0} 处垃圾`
    : `偷吃完成：金币 +${d.coin || 0}，经验 +${d.exp || 0}`)
}

function restockable() {
  return [...(props.slots.mainSlots || []), ...(props.slots.sideSlots || [])]
    .filter((s: any) => s.unlocked && Number(s.dishId) > 0 && needOf(s) > 0)
}

</script>

<template>
  <div class="space-y-4">
    <div
      v-if="feedback"
      class="rounded-lg border px-4 py-2.5 text-sm"
      :class="feedbackTone === 'ok'
        ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-900/20 dark:text-emerald-300'
        : 'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-300'"
    >
      {{ feedback }}
    </div>

    <section class="rounded-lg border border-gray-200 bg-white p-4 shadow-sm dark:border-gray-700 dark:bg-gray-800">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div class="text-sm text-gray-800 font-medium dark:text-gray-200">菜品槽位 · 补货</div>
          <div class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">只补已解锁且有菜、未满的槽位；结账消耗同上</div>
        </div>
        <button
          class="rounded-md bg-orange-500 px-3 py-1.5 text-xs text-white font-medium disabled:opacity-50"
          :disabled="!!busy || !restockable().length"
          @click="restockAll"
        >
          全部补满
        </button>
      </div>
      <div class="mt-3 space-y-2">
        <div
          v-for="s in [...(slots.mainSlots || []), ...(slots.sideSlots || [])]"
          :key="s.slotId"
          class="flex flex-wrap items-center gap-2 rounded-md border border-gray-100 px-3 py-2 dark:border-gray-700"
          :class="{ 'opacity-50': !s.unlocked }"
        >
          <div class="w-20 shrink-0 text-xs text-gray-500 dark:text-gray-400">
            {{ slotLabel(s) }}
          </div>
          <div class="flex min-w-0 flex-1 items-center gap-2">
            <img v-if="s.dishImage" :src="s.dishImage" class="h-8 w-8 shrink-0 rounded-md object-cover" :alt="s.dishName || ''" loading="lazy">
            <div class="min-w-0">
              <div class="truncate text-sm text-gray-900 dark:text-gray-100">
                {{ s.dishId ? (s.dishName || `菜品 ${s.dishId}`) : '空槽' }}
              </div>
              <div class="mt-0.5 flex items-center gap-2">
              <div class="h-1.5 w-24 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700">
                <div
                  class="h-full rounded-full"
                  :class="needOf(s) > 0 ? 'bg-amber-400' : 'bg-emerald-400'"
                  :style="{ width: `${Math.min(100, s.capacity ? (s.remaining / s.capacity) * 100 : 0)}%` }"
                />
              </div>
              <span class="text-xs text-gray-500 dark:text-gray-400">{{ s.remaining ?? 0 }} / {{ s.capacity ?? 0 }}</span>
              <span v-if="s.unlocked && needOf(s) > 0" class="text-xs text-amber-600 dark:text-amber-400">缺 {{ needOf(s) }}</span>
              </div>
            </div>
          </div>
          <template v-if="s.unlocked && Number(s.dishId) > 0 && needOf(s) > 0">
            <input
              v-model.number="restockCounts[Number(s.slotId)]"
              type="number"
              min="1"
              :max="needOf(s)"
              :placeholder="String(needOf(s))"
              class="w-20 rounded-md border border-gray-200 px-2 py-1 text-xs dark:border-gray-700 dark:bg-gray-900"
              :aria-label="`槽位 ${s.slotId} 补货数量`"
            >
            <button
              class="rounded-md border border-orange-300 px-2.5 py-1 text-xs text-orange-600 disabled:opacity-50 dark:border-orange-700 dark:text-orange-300"
              :disabled="!!busy"
              @click="restockSlot(s)"
            >
              补货
            </button>
          </template>
        </div>
      </div>
    </section>

    <section class="rounded-lg border border-gray-200 bg-white p-4 shadow-sm dark:border-gray-700 dark:bg-gray-800">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div class="text-sm text-gray-800 font-medium dark:text-gray-200">到期订单 · 结账</div>
          <div class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">到结账时间的订单逐单提交；未到期订单不会提前处理</div>
        </div>
        <button
          class="rounded-md bg-orange-500 px-3 py-1.5 text-xs text-white font-medium disabled:opacity-50"
          :disabled="!!busy"
          @click="checkout"
        >
          处理到期订单
        </button>
      </div>
    </section>

    <section v-if="learners.length" class="rounded-lg border border-gray-200 bg-white p-4 shadow-sm dark:border-gray-700 dark:bg-gray-800">
      <div class="text-sm text-gray-800 font-medium dark:text-gray-200">家中偷师客人 · 驱逐</div>
      <div class="mt-2 space-y-2">
        <div
          v-for="l in learners"
          :key="l.dispatchId"
          class="flex items-center justify-between gap-3 rounded-md border border-gray-100 px-3 py-2 dark:border-gray-700"
        >
          <div class="flex min-w-0 items-center gap-2">
            <img v-if="l.dishImage" :src="l.dishImage" class="h-8 w-8 shrink-0 rounded-md object-cover" :alt="l.dishName || ''" loading="lazy">
            <div class="min-w-0">
              <div class="truncate text-sm text-gray-900 dark:text-gray-100">{{ l.profile?.name || `GID ${l.profile?.gid || '—'}` }}</div>
              <div class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
                {{ l.dishName || `菜品 ${l.dishId}` }} · 已学 {{ l.learnedSec }}s / {{ l.planStudySec }}s · 护盾剩余 {{ Math.max(0, Math.ceil((l.protectionEndAtMs - Date.now()) / 1000)) }}s
              </div>
            </div>
          </div>
          <button
            class="shrink-0 rounded-md border border-rose-300 px-2.5 py-1 text-xs text-rose-600 disabled:opacity-50 dark:border-rose-700 dark:text-rose-300"
            :disabled="!!busy"
            @click="evict(l)"
          >
            驱逐
          </button>
        </div>
      </div>
    </section>

    <section class="rounded-lg border border-gray-200 bg-white p-4 shadow-sm dark:border-gray-700 dark:bg-gray-800">
      <div class="text-sm text-gray-800 font-medium dark:text-gray-200">好友餐厅 · 打扫 / 偷吃</div>
      <div class="mt-2 flex flex-wrap items-center gap-2">
        <input
          v-model="hostGid"
          inputmode="numeric"
          placeholder="好友 GID"
          class="w-44 rounded-md border border-gray-200 px-2.5 py-1.5 text-sm dark:border-gray-700 dark:bg-gray-900"
          aria-label="好友 GID"
        >
        <button
          class="rounded-md border border-gray-300 px-3 py-1.5 text-xs disabled:opacity-50 dark:border-gray-600"
          :disabled="!!busy"
          @click="withGid('cleanTrash')"
        >
          打扫垃圾
        </button>
        <button
          class="rounded-md border border-gray-300 px-3 py-1.5 text-xs disabled:opacity-50 dark:border-gray-600"
          :disabled="!!busy"
          @click="withGid('moochDish')"
        >
          偷吃
        </button>
      </div>
      <p class="mt-2 text-xs text-gray-500 dark:text-gray-400">
        服务端会校验好友餐厅是否有垃圾、今日次数是否用完；被拒时直接显示原因。
      </p>
    </section>
  </div>
</template>
