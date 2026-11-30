<template>
  <section class="synthetics">
    <h3>Synthetics</h3>
    <v-divider class="my-4" />

    <v-card color="#0d1117" variant="flat" class="mb-4">
      <div class="chart-wrap" aria-label="Loss and average latency by protocol">
        <apexchart type="line" height="320" :options="chartOptions" :series="series" />
      </div>
    </v-card>

    <v-alert type="warning" variant="tonal" density="compact" class="mb-4">
      Current hour will always show some loss as synthetics are processed.
    </v-alert>

    <v-sheet color="#0d1117">
      <v-data-table :headers="headers" :items="tableRows" :loading="loading"
        :items-per-page="50" :items-per-page-options="[25, 50, 100, 250]"
        :no-data-text="errorMessage || 'No synthetic results.'"
        item-value="id" mobile-breakpoint="md" class="app-table" density="comfortable">
        <template #item.protocol="{ item }">
          <v-chip size="small" variant="tonal"
            :color="item.protocol === 'netflow' ? 'orange' : 'rose'">
            {{ protocolLabel(item.protocol) }}
          </v-chip>
        </template>
        <template #item.hour="{ item }">
          <span class="timestamp">{{ formatHour(item.hour) }}</span>
          <v-chip v-if="item.hour === currentHour" size="x-small" variant="tonal"
            color="orange" class="ml-2">Current Hour</v-chip>
        </template>
        <template #item.sent="{ item }">{{ formatCount(item.sent) }}</template>
        <template #item.processed="{ item }">{{ formatCount(item.processed) }}</template>
        <template #item.loss="{ item }">
          <span :class="{ 'text-rose': item.loss > 0 }">{{ formatCount(item.loss) }}</span>
        </template>
        <template #item.loss_pct="{ item }">{{ formatPercent(item.loss_pct) }}</template>
        <template #item.min_latency_ms="{ item }">{{ formatLatency(item.min_latency_ms) }}</template>
        <template #item.avg_latency_ms="{ item }">{{ formatLatency(item.avg_latency_ms) }}</template>
        <template #item.max_latency_ms="{ item }">{{ formatLatency(item.max_latency_ms) }}</template>
      </v-data-table>
    </v-sheet>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import type { ApexOptions } from "apexcharts";
import { getSynthetics } from "@/services/synthetics";
import { useNotificationStore } from "@/stores/notification";
import type { SyntheticStat } from "@/types/synthetics";
import { HOUR_MS } from "@/utils/senderstats";

const stats = ref<SyntheticStat[]>([]);
const currentHour = ref(Math.floor(Date.now() / HOUR_MS) * HOUR_MS / 1000);
const loading = ref(false);
const errorMessage = ref("");
const notificationStore = useNotificationStore();
const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const dateFormatter = new Intl.DateTimeFormat(undefined, {
  year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
});
const axisFormatter = new Intl.DateTimeFormat(undefined, {
  month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
});
const formatHour = (hour: number) => dateFormatter.format(new Date(hour * 1000));
const formatCount = (value: number) => value.toLocaleString();
const formatDecimal = (value: number | null) => value === null ? "-" : value.toLocaleString(
  undefined, { maximumFractionDigits: 2 }
);
const formatPercent = (value: number | null) => value === null ? "-" : `${formatDecimal(value)}%`;
const formatSeconds = (value: number | null) => value === null ? "-"
  : `${value.toLocaleString(undefined, { maximumFractionDigits: 0 })}s`;
const formatLatency = (value: number | null) => formatSeconds(value === null ? null : value / 1000);
const protocolLabel = (protocol: SyntheticStat["protocol"]) => protocol === "netflow" ? "NetFlow" : "IPFIX";
const tableRows = computed(() => stats.value
  .filter(item => item.sent !== 0 || item.processed !== 0)
  .sort((a, b) => b.hour - a.hour || a.protocol.localeCompare(b.protocol))
  .map(item => ({ ...item, id: `${item.protocol}-${item.hour}` })));
const series = computed(() => {
  const protocols: SyntheticStat["protocol"][] = ["netflow", "ipfix"];
  return protocols.flatMap(protocol => {
    const rows = stats.value.filter(item => item.protocol === protocol)
      .sort((a, b) => a.hour - b.hour);
    if (!rows.length) return [];
    return [
      {
        name: `${protocolLabel(protocol)} loss`, protocol, metric: "loss" as const,
        data: rows.map(item => ({ x: item.hour * 1000, y: item.loss_pct })),
      },
      {
        name: `${protocolLabel(protocol)} avg latency`, protocol, metric: "latency" as const,
        data: rows.map(item => ({
          x: item.hour * 1000,
          y: item.avg_latency_ms === null ? null : item.avg_latency_ms / 1000,
        })),
      },
    ];
  });
});
const chartEnd = computed(() => (
  stats.value.length
    ? Math.max(...stats.value.map(item => item.hour * 1000))
    : Math.floor(Date.now() / HOUR_MS) * HOUR_MS
) + HOUR_MS);
const chartOptions = computed<ApexOptions>(() => ({
  chart: {
    id: "synthetics-chart", background: "#0d1117", foreColor: "#b1b8c0",
    toolbar: { show: false }, zoom: { enabled: false }, animations: { enabled: false },
  },
  colors: series.value.map(group => group.protocol === "netflow" ? "#f86b40" : "#f63c61"),
  stroke: { curve: "smooth", width: 2, dashArray: series.value.map(group => group.metric === "latency" ? 5 : 0) },
  markers: { size: 0 },
  dataLabels: { enabled: false },
  grid: { borderColor: "#333" },
  xaxis: {
    type: "numeric", min: chartEnd.value - 100 * HOUR_MS, max: chartEnd.value, tickAmount: 50,
    labels: {
      rotate: -45,
      rotateAlways: true,
      formatter: (value: string) => axisFormatter.format(new Date(Number(value))),
      style: { colors: "#b1b8c0" },
    },
    axisBorder: { color: "#333" }, axisTicks: { color: "#333" },
  },
  yaxis: [
    {
      seriesName: series.value.filter(group => group.metric === "loss").map(group => group.name),
      min: 0, forceNiceScale: true,
      title: { text: "Loss (%)", style: { color: "#b1b8c0" } },
      labels: { formatter: value => formatPercent(value), style: { colors: "#b1b8c0" } },
    },
    {
      seriesName: series.value.filter(group => group.metric === "latency").map(group => group.name),
      opposite: true, min: 0, forceNiceScale: true,
      title: { text: "Avg latency (s)", style: { color: "#b1b8c0" } },
      labels: { formatter: value => formatSeconds(value), style: { colors: "#b1b8c0" } },
    },
  ],
  tooltip: {
    theme: "dark", shared: true, intersect: false,
    x: { formatter: value => formatHour(value / 1000) },
    y: series.value.map(group => ({
      formatter: (value: number) => group.metric === "latency" ? formatSeconds(value) : formatPercent(value),
    })),
  },
  legend: { position: "top", horizontalAlign: "right", labels: { colors: "#b1b8c0" } },
  noData: { text: loading.value ? "Loading synthetics..." : errorMessage.value || "No synthetic results." },
  responsive: [{ breakpoint: 600, options: {
    chart: { height: 280 }, legend: { position: "bottom", horizontalAlign: "center" },
  } }],
}));
const headers = [
  { title: "Protocol", key: "protocol" },
  { title: `Hour (${timezone})`, key: "hour" },
  { title: "Sent", key: "sent", align: "end" as const },
  { title: "Processed", key: "processed", align: "end" as const },
  { title: "Loss", key: "loss", align: "end" as const },
  { title: "Loss (%)", key: "loss_pct", align: "end" as const },
  { title: "Min latency (s)", key: "min_latency_ms", align: "end" as const },
  { title: "Avg latency (s)", key: "avg_latency_ms", align: "end" as const },
  { title: "Max latency (s)", key: "max_latency_ms", align: "end" as const },
];

let requestId = 0;
let refreshTimer: ReturnType<typeof setInterval>;
async function loadStats() {
  const currentRequest = ++requestId;
  currentHour.value = Math.floor(Date.now() / HOUR_MS) * HOUR_MS / 1000;
  loading.value = true;
  errorMessage.value = "";
  try {
    const result = await getSynthetics();
    if (currentRequest !== requestId) return;
    stats.value = result.stats;
  } catch (error) {
    if (currentRequest !== requestId) return;
    console.error("Error loading synthetics:", error);
    errorMessage.value = "Unable to load synthetics.";
    notificationStore.showError(errorMessage.value);
  } finally {
    if (currentRequest === requestId) loading.value = false;
  }
}

onMounted(() => {
  refreshTimer = setInterval(() => { if (!loading.value) loadStats(); }, 60_000);
  return loadStats();
});
onBeforeUnmount(() => {
  requestId++;
  clearInterval(refreshTimer);
});
</script>

<style scoped>
.synthetics, .chart-wrap { min-width: 0; }
.chart-wrap { padding: 12px 12px 4px; }
.timestamp { white-space: nowrap; }
</style>
