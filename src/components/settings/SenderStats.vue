<template>
  <section class="sender-stats">
    <h3>Sender Stats</h3>
    <v-divider class="my-4" />

    <v-alert v-if="errorMessage" type="error" variant="tonal" class="mb-4" role="alert">
      {{ errorMessage }}
      <template #append>
        <v-btn variant="text" :loading="loading" @click="loadStats">Retry</v-btn>
      </template>
    </v-alert>

    <v-card v-else color="#0d1117" variant="flat" class="mb-4">
      <div class="chart-wrap" :aria-label="`${metricLabel} by sender and collector over 100 hours`">
        <apexchart type="line" height="320" :options="chartOptions" :series="series" />
      </div>
    </v-card>

    <v-sheet color="#0d1117">
      <v-data-table v-model:page="page" :headers="headers" :items="tableRows" :loading="loading"
        :items-per-page="50" :items-per-page-options="[25, 50, 100, 250]"
        :no-data-text="errorMessage ? 'History could not be loaded.' : 'No sender stats.'"
        item-value="id" mobile-breakpoint="md" class="app-table" density="comfortable">
        <template #item.timestamp="{ item }">
          <span class="timestamp" :title="item.timestamp">{{ formatTimestamp(item.timestamp) }}</span>
          <v-chip v-if="Date.parse(item.timestamp) === Date.parse(currentTimestamp)" size="x-small" variant="tonal"
            color="orange" class="ml-2">Current Hour</v-chip>
        </template>
        <template #item.sender_ip="{ item }">
          <span class="monospace">{{ item.sender_ip }}</span>
        </template>
        <template #item.collector="{ item }">
          <v-chip size="small" variant="tonal"
            :color="item.collector === 'netflow' ? 'blue-lighten-2' : 'blush'">
            {{ collectorLabel(item.collector) }}
          </v-chip>
        </template>
        <template #item.packet_count="{ item }">{{ formatCount(item.packet_count) }}</template>
        <template #item.flow_count="{ item }">{{ formatCount(item.flow_count) }}</template>
        <template #item.error_count="{ item }">
          <span :class="{ 'text-rose': item.error_count > 0 }">{{ formatCount(item.error_count) }}</span>
        </template>
      </v-data-table>
    </v-sheet>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import axios from "axios";
import type { ApexOptions } from "apexcharts";
import { getSenderStats } from "@/services/senderstats";
import { useNotificationStore } from "@/stores/notification";
import type { SenderCollector, SenderStat } from "@/types/senderstats";
import { HOUR_MS, senderHourWindow, senderKey } from "@/utils/senderstats";

const stats = ref<SenderStat[]>([]);
const hours = ref(senderHourWindow(Date.now()));
const loading = ref(false);
const page = ref(1);
const errorMessage = ref("");
const notificationStore = useNotificationStore();
const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const dateFormatter = new Intl.DateTimeFormat(undefined, {
  year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
});
const axisFormatter = new Intl.DateTimeFormat(undefined, {
  month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
});
const formatTimestamp = (timestamp: string) => dateFormatter.format(new Date(timestamp));
const formatCount = (count: number) => count.toLocaleString();
const collectorLabel = (collector: SenderCollector) => collector === "netflow" ? "NetFlow v5" : "IPFIX";
const metricLabel = "Parsed UDP packets";
const reportedRows = computed(() => stats.value.filter(row => {
  const timestamp = Date.parse(row.timestamp);
  return timestamp >= hours.value[0]! && timestamp < hours.value[99]! + HOUR_MS;
}).map(row => ({ ...row, id: `${senderKey(row)} / ${Date.parse(row.timestamp)}` })));
const tableRows = computed(() => [...reportedRows.value].sort((a, b) => b.timestamp.localeCompare(a.timestamp)));
const currentTimestamp = computed(() => new Date(hours.value[99]!).toISOString());
const series = computed(() => {
  const groups = new Map<string, { name: string; data: { x: number; y: number }[] }>();
  for (const row of [...reportedRows.value].sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp))) {
    const key = senderKey(row);
    let group = groups.get(key);
    if (!group) {
      group = { name: `${row.sender_ip} / ${collectorLabel(row.collector)}`, data: [] };
      groups.set(key, group);
    }
    group.data.push({ x: Date.parse(row.timestamp), y: row.packet_count });
  }
  return [...groups.values()];
});
const chartOptions = computed<ApexOptions>(() => ({
  chart: {
    id: "sender-stats-chart", background: "#0d1117", foreColor: "#b1b8c0",
    toolbar: { show: false }, zoom: { enabled: false }, animations: { enabled: false },
  },
  colors: ["#5CDD8B", "#3498db", "#f09fa6", "#f86b40", "#a78bfa", "#22d3ee"],
  stroke: { curve: "smooth", width: 2 },
  markers: { size: 0 },
  dataLabels: { enabled: false },
  grid: { borderColor: "#333" },
  xaxis: {
    // Numeric time coordinates keep date ticks independent of sparse data.
    type: "numeric", min: hours.value[0], max: hours.value[99]! + HOUR_MS, tickAmount: 50,
    labels: {
      rotate: -45,
      rotateAlways: true,
      formatter: (value: string) => axisFormatter.format(new Date(Number(value))),
      style: { colors: "#b1b8c0" },
    },
    axisBorder: { color: "#333" }, axisTicks: { color: "#333" },
  },
  yaxis: {
    min: 0, forceNiceScale: true,
    labels: { formatter: value => formatCount(Math.round(value)), style: { colors: "#b1b8c0" } },
  },
  tooltip: {
    theme: "dark", shared: true, intersect: false,
    x: { formatter: value => formatTimestamp(new Date(value).toISOString()) },
    y: { formatter: value => `${formatCount(value)} ${metricLabel.toLowerCase()}` },
  },
  legend: { position: "top", horizontalAlign: "right", labels: { colors: "#b1b8c0" } },
  noData: { text: loading.value ? "Loading sender stats..." : "No sender stats." },
  responsive: [{ breakpoint: 600, options: {
    chart: { height: 280 }, legend: { position: "bottom", horizontalAlign: "center" },
  } }],
}));
const headers = [
  { title: `Hour (${timezone})`, key: "timestamp" },
  { title: "Sender IP", key: "sender_ip" },
  { title: "Collector", key: "collector" },
  { title: "Packets", key: "packet_count", align: "end" as const },
  { title: "Flows", key: "flow_count", align: "end" as const },
  { title: "Errors", key: "error_count", align: "end" as const },
];

let requestId = 0;
let refreshTimer: ReturnType<typeof setInterval> | undefined;
async function loadStats() {
  const currentRequest = ++requestId;
  loading.value = true;
  errorMessage.value = "";
  try {
    const result = await getSenderStats();
    if (currentRequest !== requestId) return;
    hours.value = senderHourWindow(Date.now());
    stats.value = result.stats;
  } catch (error) {
    if (currentRequest !== requestId) return;
    let message = "Unable to load sender stats.";
    if (axios.isAxiosError<{ error?: string }>(error)) {
      const detail = error.response?.data?.error;
      if (typeof detail === "string") message += ` ${detail}`;
    }
    stats.value = [];
    errorMessage.value = message;
    notificationStore.showError(message);
  } finally {
    if (currentRequest === requestId) loading.value = false;
  }
}

onMounted(() => {
  loadStats();
  refreshTimer = setInterval(() => { if (!loading.value) loadStats(); }, 60_000);
});
onBeforeUnmount(() => {
  requestId++;
  clearInterval(refreshTimer);
});
</script>

<style scoped>
.sender-stats, .chart-wrap { min-width: 0; }
.chart-wrap { padding: 12px 12px 4px; }
.timestamp, .monospace { white-space: nowrap; }
.monospace { font-family: monospace; }
</style>
