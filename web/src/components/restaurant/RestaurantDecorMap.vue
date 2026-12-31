<script setup lang="ts">
/**
 * 餐厅 · 2.5D 布局视图（只读渲染）。
 *
 * 投影参数来自官方 RSTRestaurantMap（见 RestaurantConfig.json.map）：
 *   grid: cols=40 rows=58 tile_width=218 tile_height=108 projection=0 origin=1
 *   anchor_cell=(15,15)  min_cell=(-10,-28)  world_bounds_px={up:3300,down:1650,left:2450,right:2450}
 * 采用标准等距投影：sx=(x-y)*tileW/2, sy=(x+y)*tileH/2，再以 anchor 对齐世界坐标原点。
 * 注意：该公式与 world_bounds/anchor 的精确对齐关系尚未用官方渲染验证（客户端代码不读取该表），
 * 若与你游戏内观感不符，只影响偏移/缩放，不影响物件相对位置与空间占用。
 */
import { computed } from 'vue'

const props = defineProps<{
  data: any | null
  map: any | null
  zones: any[]
  selectedId?: number | null
}>()
const emit = defineEmits<{ pick: [furniture: any] }>()

const TILE_W = computed(() => Number(props.map?.grid?.tile_width) || 218)
const TILE_H = computed(() => Number(props.map?.grid?.tile_height) || 108)
const ANCHOR = computed(() => props.map?.anchor_cell || { x: 15, y: 15 })
// 室内裁剪：GRID 大图不直接画，仅保留作兜底（bounds 从 indoorBounds/indoor 区域段计算）。

const furnitures = computed(() => props.data?.layout?.furnitures || [])

interface Placed {
  key: string
  x: number
  y: number
  sx: number
  sy: number
  name: string
  image: string
  layer: number
  type: string
  w: number
  h: number
  direction: number
  zoneId: number
  placement: any
}

function iso(x: number, y: number) {
  const ax = Number(ANCHOR.value.x) || 0
  const ay = Number(ANCHOR.value.y) || 0
  return {
    sx: ((x - ax) - (y - ay)) * TILE_W.value / 2,
    sy: ((x - ax) + (y - ay)) * TILE_H.value / 2,
  }
}

const placed = computed<Placed[]>(() => {
  const list: Placed[] = []
  for (const f of furnitures.value) {
    const p = f.placement
    if (!p)
      continue
    const { sx, sy } = iso(Number(p.positionX), Number(p.positionY))
    list.push({
      key: String(f.instanceId),
      x: Number(p.positionX),
      y: Number(p.positionY),
      sx,
      sy,
      name: f.name || `家具 ${f.itemId}`,
      image: f.skin?.image || f.image || '',
      layer: Number(f.placeLayer || 0),
      type: f.furnitureType || '',
      w: Number(f.gridWidth || 1),
      h: Number(f.gridHeight || 1),
      direction: Number(p.direction || 0),
      zoneId: Number(p.zoneId || 0),
      placement: p,
    })
  }
  // 按等距深度排序（y+x 越大越靠前），层高优先
  list.sort((a, b) => (a.layer - b.layer) || ((a.x + a.y) - (b.x + b.y)) || (a.key < b.key ? -1 : 1))
  return list
})

const unplaced = computed(() => furnitures.value.filter((f: any) => !f.placement))

// 只显示餐厅室内（厨房/大厅/出餐区/墙/学艺区）；街区（zones 中 outdoor）不画、也不计入裁剪框。
const indoorZones = computed(() => props.zones.filter((z: any) => z.indoor !== false))
// 只统计“室内”的家具用于地面坐标判定；街区（indoor=false）的家具不画。
const outdoorFurniture = computed(() => placed.value.filter((f: any) => props.zones.length
  && props.zones.some((z: any) => z.id === f.zoneId && z.indoor === false)))
const indoorPlaced = computed(() => placed.value.filter((f: any) => !outdoorFurniture.value.includes(f)))

const bounds = computed(() => {
  // 室内裁剪框：后端 layout 响应里的 indoorBounds（所有 indoor 区域段的并集）；缺省回退到室内区域段。
  const indoor = (props.data as any)?.indoorBounds
  let minX = Number(indoor?.x ?? NaN)
  let minY = Number(indoor?.y ?? NaN)
  let cols = Number(indoor?.cols ?? NaN)
  let rows = Number(indoor?.rows ?? NaN)
  if (!Number.isFinite(minX) || !Number.isFinite(cols)) {
    minX = Number.POSITIVE_INFINITY
    minY = Number.POSITIVE_INFINITY
    let maxX = Number.NEGATIVE_INFINITY
    let maxY = Number.NEGATIVE_INFINITY
    for (const z of indoorZones.value) {
      for (const s of z.segments || []) {
        minX = Math.min(minX, Number(s.x))
        minY = Math.min(minY, Number(s.y))
        maxX = Math.max(maxX, Number(s.x) + Number(s.cols || 1))
        maxY = Math.max(maxY, Number(s.y) + Number(s.rows || 1))
      }
    }
    if (!Number.isFinite(minX)) { minX = 0; minY = 0; cols = 12; rows = 12 }
    else { cols = maxX - minX; rows = maxY - minY }
  }
  const corners = [
    iso(minX, minY), iso(minX + cols, minY), iso(minX, minY + rows), iso(minX + cols, minY + rows),
  ]
  const xs = corners.map(c => c.sx)
  const ys = corners.map(c => c.sy)
  return {
    x: minX, y: minY,
    minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys),
    cols, rows,
  }
})

const VIEW_PAD = 60
const viewBox = computed(() => {
  const b = bounds.value
  return `${b.minX - VIEW_PAD} ${b.minY - VIEW_PAD} ${b.maxX - b.minX + VIEW_PAD * 2} ${b.maxY - b.minY + VIEW_PAD * 2}`
})

// 地面网格线（每格一条，用路径拼起来，避免上千个 DOM 节点）
const gridPaths = computed(() => {
  const b = bounds.value
  const minX = b.x
  const minY = b.y
  const lines: string[] = []
  for (let x = minX; x <= minX + b.cols; x++) {
    const a = iso(x, minY)
    const c = iso(x, minY + b.rows)
    lines.push(`M${a.sx.toFixed(1)},${a.sy.toFixed(1)}L${c.sx.toFixed(1)},${c.sy.toFixed(1)}`)
  }
  for (let y = minY; y <= minY + b.rows; y++) {
    const a = iso(minX, y)
    const c = iso(minX + b.cols, y)
    lines.push(`M${a.sx.toFixed(1)},${a.sy.toFixed(1)}L${c.sx.toFixed(1)},${c.sy.toFixed(1)}`)
  }
  return lines.join('')
})

// 区域多边形（zones 带 segments: {x,y,cols,rows}，网格坐标）
function zonePolygon(zone: any): string {
  const pts: string[] = []
  for (const s of zone.segments || []) {
    const x0 = Number(s.x)
    const y0 = Number(s.y)
    const x1 = x0 + Number(s.cols || 1)
    const y1 = y0 + Number(s.rows || 1)
    for (const [x, y] of [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as const) {
      const p = iso(x, y)
      pts.push(`${p.sx.toFixed(1)},${p.sy.toFixed(1)}`)
    }
  }
  return pts.join(' ')
}

const zoneColors = ['#60a5fa', '#f59e0b', '#34d399', '#a78bfa', '#f472b6', '#22d3ee', '#fb923c']

function zoneLabel(zone: any) {
  const s = (zone.segments || [])[0]
  if (!s)
    return { sx: 0, sy: 0 }
  return iso(Number(s.x) + Number(s.cols || 1) / 2, Number(s.y) + Number(s.rows || 1) / 2)
}
</script>

<template>
  <div class="min-w-0 space-y-2">
    <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-500 dark:text-gray-400">
      <span>室内等距视图（{{ bounds.cols }}×{{ bounds.rows }} 格）· 仅显示厨房/大厅/出餐区/墙/学艺区</span>
      <span>{{ placed.length }} 件已摆放</span>
      <span v-if="unplaced.length">· {{ unplaced.length }} 件未摆放</span>
      <span v-if="outdoorFurniture.length" class="text-gray-400">街区家具 {{ outdoorFurniture.length }} 件不显示</span>
      <span class="text-amber-600 dark:text-amber-400">投影偏移为按配置推算、未与官方渲染逐像素核对</span>
    </div>

    <div class="overflow-x-auto rounded-lg border border-gray-200 bg-gray-50 dark:border-gray-700 dark:bg-gray-900/40">
      <div class="relative" style="min-width: 900px; height: 460px;">
        <svg :viewBox="viewBox" class="h-full w-full" preserveAspectRatio="xMidYMid meet">
          <!-- 地面（仅室内：厨房/大厅/出餐区/墙/学艺区） -->
          <polygon
            :points="zonePolygon({ segments: [{ x: bounds.x, y: bounds.y, cols: bounds.cols, rows: bounds.rows }] })"
            fill="#e5e7eb"
            class="dark:opacity-80"
          />
          <path :d="gridPaths" stroke="#cbd5e1" stroke-width="1" fill="none" opacity="0.6" />
          <!-- 区域 -->
          <template v-for="(z, i) in indoorZones" :key="z.id">
            <polygon
              v-if="zonePolygon(z)"
              :points="zonePolygon(z)"
              :fill="zoneColors[i % zoneColors.length]"
              fill-opacity="0.16"
              :stroke="zoneColors[i % zoneColors.length]"
              stroke-width="2"
              stroke-dasharray="6 4"
            />
            <text
              v-if="zonePolygon(z) && (z.segments || [])[0]"
              :x="zoneLabel(z).sx"
              :y="zoneLabel(z).sy"
              text-anchor="middle"
              class="select-none"
              font-size="16"
              fill="#475569"
            >
              {{ z.name }}
            </text>
          </template>
          <!-- 家具（按等距深度从后到前） -->
          <g
            v-for="f in indoorPlaced"
            :key="f.key"
            class="cursor-pointer"
            :transform="`translate(${f.sx}, ${f.sy})`"
            @click="emit('pick', furnitures.find((x: any) => x.instanceId === Number(f.key)))"
          >
            <ellipse cx="0" cy="0" :rx="Math.max(18, f.w * 22)" :ry="Math.max(8, f.h * 10)" fill="#000" opacity="0.12" />
            <rect
              v-if="selectedId === Number(f.key)"
              :x="-(f.w * 44) / 2 - 4"
              :y="-(f.h * 44) / 2 - 22"
              :width="f.w * 44 + 8"
              :height="f.h * 44 + 8"
              rx="6"
              fill="none"
              stroke="#f97316"
              stroke-width="3"
              stroke-dasharray="6 3"
            />
            <image
              v-if="f.image"
              :href="f.image"
              :x="-(f.w * 44) / 2"
              :y="-(f.h * 44) / 2 - 18"
              :width="f.w * 44"
              :height="f.h * 44"
              preserveAspectRatio="xMidYMid meet"
            >
              <title>{{ f.name }}（{{ f.type }}，{{ f.x }},{{ f.y }}）</title>
            </image>
            <rect
              v-else
              :x="-(f.w * 44) / 2"
              :y="-(f.h * 44) / 2"
              :width="f.w * 44"
              :height="f.h * 44"
              rx="4"
              fill="#fbbf24"
              fill-opacity="0.55"
              stroke="#b45309"
            >
              <title>{{ f.name }}（{{ f.type }}，{{ f.x }},{{ f.y }}）</title>
            </rect>
          </g>
        </svg>
      </div>
    </div>

    <!-- 未摆放 -->
    <div v-if="unplaced.length" class="rounded-lg border border-amber-200 bg-amber-50/60 px-3 py-2 text-xs text-amber-700 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-300">
      <span class="font-medium">未摆放家具：</span>
      <span v-for="(u, i) in unplaced" :key="u.instanceId" class="ml-1 inline-flex items-center gap-1">
        <img v-if="u.skin?.image || u.image" :src="u.skin?.image || u.image" class="h-5 w-5 rounded object-cover" :alt="u.name || ''" loading="lazy">
        {{ u.name || u.instanceId }}<template v-if="i !== unplaced.length - 1">、</template>
      </span>
    </div>
  </div>
</template>
