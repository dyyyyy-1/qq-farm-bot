<script setup lang="ts">
/**
 * 餐厅 · 工作（只读）：员工总览、雇佣记录、偷师派遣、家中客人。
 * 数据来自 GET /api/restaurant/work（GetEmployOverview / GetEmploymentRecords / GetStudyDispatches / GetHostLearners）。
 */
import { computed } from 'vue'

const props = defineProps<{ data: any | null, loading: boolean, error: string }>()

const JOB_NAME: Record<number, string> = { 0: '无', 1: '主厨', 2: '服务员', 3: '采购' }
const DISPATCH_STATE: Record<number, string> = { 0: '未知', 1: '学习中', 2: '学习中', 3: '已结束' }
const END_REASON: Record<number, string> = { 0: '', 1: '学成', 2: '召回', 3: '到期', 4: '被驱逐', 5: '主动召回' }

const employer = computed(() => props.data?.employer || { staffs: [], maxStaffs: 0, quotas: [] })
const records = computed(() => props.data?.records || [])
const dispatches = computed(() => props.data?.studyDispatches || [])
const hostLearners = computed(() => props.data?.hostLearners || [])
const fmt = (sec: number) => {
  const s = Math.max(0, Math.floor(Number(sec) || 0))
  return `${Math.floor(s / 3600)}h${Math.floor((s % 3600) / 60)}m`
}
const time = (ms: number) => (ms ? new Date(ms).toLocaleString('zh-CN', { hour12: false }) : '—')
</script>

<template>
  <div class="space-y-4">
    <div v-if="error" class="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-700 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-300">
      {{ error }}
    </div>
    <div v-else-if="loading && !data" class="border border-gray-200 rounded-lg border-dashed px-6 py-10 text-center text-sm text-gray-500 dark:border-gray-700">
      正在读取工作信息…
    </div>
    <template v-else>
      <section>
        <div class="mb-2 flex items-center justify-between text-sm text-gray-900 font-semibold dark:text-gray-100">
          <span>员工</span>
          <span class="text-xs text-gray-500 font-normal dark:text-gray-400">{{ employer.staffs.length }} / {{ employer.maxStaffs || '—' }}</span>
        </div>
        <div v-if="!employer.staffs.length" class="border border-gray-200 rounded-lg border-dashed px-4 py-6 text-center text-sm text-gray-500 dark:border-gray-700">
          暂无员工
        </div>
        <div v-else class="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          <div v-for="s in employer.staffs" :key="s.staffId" class="rounded-lg border border-gray-200 bg-white px-3 py-2 shadow-sm dark:border-gray-700 dark:bg-gray-800">
            <div class="flex items-center justify-between gap-2">
              <div class="truncate text-sm text-gray-900 font-medium dark:text-gray-100">{{ s.profile?.name || `员工 ${s.staffId}` }}</div>
              <span class="shrink-0 text-xs text-gray-500 dark:text-gray-400">{{ JOB_NAME[s.job] || `岗位 ${s.job}` }}</span>
            </div>
            <div class="mt-1 text-xs text-gray-500 dark:text-gray-400">
              <span v-if="s.buffs?.length">{{ s.buffs.map((b: any) => b.name).filter(Boolean).join('、') }}</span>
              <span v-if="s.endAt" class="ml-2">至 {{ time(s.endAt * 1000) }}</span>
            </div>
          </div>
        </div>
      </section>

      <section>
        <div class="mb-2 text-sm text-gray-900 font-semibold dark:text-gray-100">偷师派遣</div>
        <div v-if="!dispatches.length" class="border border-gray-200 rounded-lg border-dashed px-4 py-6 text-center text-sm text-gray-500 dark:border-gray-700">
          暂无偷师记录
        </div>
        <div v-else class="space-y-2">
          <div v-for="d in dispatches" :key="d.dispatchId" class="rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm shadow-sm dark:border-gray-700 dark:bg-gray-800">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <span class="flex min-w-0 items-center gap-2 text-gray-900 dark:text-gray-100">
                <img v-if="d.dishImage" :src="d.dishImage" class="h-6 w-6 shrink-0 rounded object-cover" :alt="d.dishName || '菜品'" loading="lazy">
                <span class="truncate">{{ d.dishName || `菜品 ${d.dishId}` }} · 来自 {{ d.hostGid }}</span>
              </span>
              <span class="text-xs text-gray-500 dark:text-gray-400">{{ DISPATCH_STATE[d.state] || `状态 ${d.state}` }}<template v-if="d.endReason"> · {{ END_REASON[d.endReason] || `原因 ${d.endReason}` }}</template></span>
            </div>
            <div class="mt-1 text-xs text-gray-500 dark:text-gray-400">
              已学 {{ fmt(d.learnedSec) }} / {{ fmt(d.planStudySec) }} · 预计熟练度 {{ d.expectedProficiency }}<template v-if="d.gainedProficiency"> · 已获得 {{ d.gainedProficiency }}</template>
            </div>
          </div>
        </div>
      </section>

      <section>
        <div class="mb-2 text-sm text-gray-900 font-semibold dark:text-gray-100">家中客人（正在学习）</div>
        <div v-if="!hostLearners.length" class="border border-gray-200 rounded-lg border-dashed px-4 py-6 text-center text-sm text-gray-500 dark:border-gray-700">
          暂无客人
        </div>
        <div v-else class="grid gap-2 sm:grid-cols-2">
          <div v-for="l in hostLearners" :key="l.dispatchId" class="rounded-lg border border-gray-200 bg-white px-3 py-2 shadow-sm dark:border-gray-700 dark:bg-gray-800">
            <div class="flex items-center justify-between gap-2">
              <span class="truncate text-sm text-gray-900 font-medium dark:text-gray-100">{{ l.profile?.name || l.profile?.gid }}</span>
              <span class="flex shrink-0 items-center gap-1 text-xs text-gray-500 dark:text-gray-400"><img v-if="l.dishImage" :src="l.dishImage" class="h-5 w-5 rounded object-cover" :alt="l.dishName || ''" loading="lazy">{{ l.dishName || `菜品 ${l.dishId}` }}</span>
            </div>
            <div class="mt-1 text-xs text-gray-500 dark:text-gray-400">
              已学 {{ fmt(l.learnedSec) }} / {{ fmt(l.planStudySec) }} · 保护至 {{ time(l.protectionEndAtMs) }}
            </div>
          </div>
        </div>
      </section>

      <section v-if="records.length">
        <div class="mb-2 text-sm text-gray-900 font-semibold dark:text-gray-100">雇佣记录</div>
        <div class="space-y-1 text-xs text-gray-500 dark:text-gray-400">
          <div v-for="r in records.slice(0, 20)" :key="r.employmentId" class="flex flex-wrap justify-between gap-2 border-b border-gray-100 py-1 last:border-b-0 dark:border-gray-700">
            <span>{{ r.profile?.name || r.employmentId }} · {{ JOB_NAME[r.job] || r.job }} · {{ time(r.startAt) }}</span>
            <span>工作 {{ fmt(r.workSec) }} · 工资 {{ r.employeeFinal ?? r.baseWage }}</span>
          </div>
        </div>
      </section>
    </template>
  </div>
</template>
