<script setup lang="ts">
/**
 * 餐厅 · 装修（只读）：布局详情（家具摆放）与扩建。
 * 数据来自 GET /api/restaurant/layout（GetLayout）。
 */
import { computed } from 'vue'

const props = defineProps<{ data: any | null, loading: boolean, error: string }>()
const emit = defineEmits<{ reload: [] }>()

const layout = computed(() => props.data?.layout || null)
const furnitures = computed(() => layout.value?.furnitures || [])
const expansion = computed(() => props.data?.expansion || null)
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
      </div>
      <div class="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <div v-for="f in furnitures" :key="f.instanceId" class="flex items-center gap-2 rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm shadow-sm dark:border-gray-700 dark:bg-gray-800">
          <img v-if="f.skin?.image || f.image" :src="f.skin?.image || f.image" class="h-9 w-9 shrink-0 rounded-md object-cover" :alt="f.name || '家具'" loading="lazy">
          <div class="min-w-0">
            <div class="truncate text-gray-900 font-medium dark:text-gray-100">{{ f.name || f.itemId }}</div>
            <div class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
              Lv.{{ f.level }}
              <template v-if="f.skin?.name"> · {{ f.skin.name }}</template>
              <template v-if="f.placement"> · 区域 {{ f.placement.zoneId }} ({{ f.placement.positionX }},{{ f.placement.positionY }})</template>
            </div>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>
