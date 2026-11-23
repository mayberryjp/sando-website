<template>
  <section class="dhcp-logs">
    <div class="d-flex align-center mb-3">
      <h3 class="text-h6">DHCP Logs</h3>
      <v-spacer />
      <v-btn icon="mdi-refresh" variant="text" size="small" aria-label="Refresh DHCP logs"
        :loading="loading" @click="loadLogs" />
    </div>

    <v-row dense class="mb-3">
      <v-col cols="12" sm="6">
        <v-combobox v-model="filters.client_mac" :items="clientMacOptions"
          label="Client MAC" placeholder="All MAC addresses" persistent-placeholder
          variant="filled" density="compact" clearable hide-details />
      </v-col>
      <v-col cols="12" sm="6">
        <v-select v-model="filters.event" :items="eventOptions" label="Event"
          variant="filled" density="compact" hide-details />
      </v-col>
    </v-row>

    <v-alert v-if="errorMessage" type="error" variant="tonal" class="mb-4" role="alert">
      {{ errorMessage }}
      <template #append>
        <v-btn variant="text" :loading="loading" @click="loadLogs">Retry</v-btn>
      </template>
    </v-alert>

    <v-sheet color="#0d1117">
      <v-data-table-server
        v-model:page="page"
        v-model:items-per-page="itemsPerPage"
        v-model:expanded="expanded"
        :headers="headers"
        :items="logs"
        :items-length="total"
        :items-per-page-options="[25, 50, 100, 250]"
        :loading="loading"
        :no-data-text="errorMessage ? 'History could not be loaded.' : 'No DHCP events match these filters.'"
        item-value="id"
        show-expand
        mobile-breakpoint="md"
        class="app-table"
        density="comfortable"
        @update:options="loadLogs"
      >
        <template #item.timestamp="{ item }">
          <span class="timestamp" :title="item.timestamp">{{ formatTimestamp(item.timestamp) }}</span>
        </template>
        <template #item.interface="{ item }">
          <v-chip v-if="item.interface !== null" size="small" variant="outlined" color="blue-grey-lighten-2">
            {{ item.interface }}
          </v-chip>
          <span v-else class="text-disabled">&mdash;</span>
        </template>
        <template #item.event="{ item }">
          <v-chip :color="eventStyle(item.event).color" :prepend-icon="eventStyle(item.event).icon"
            size="small" variant="tonal" class="event-chip">
            {{ eventLabel(item.event) }}
          </v-chip>
        </template>
        <template #item.dhcp_message="{ item }">
          <v-chip v-if="item.dhcp_message !== null" size="small" variant="tonal"
            :color="messageColor(item.dhcp_message)">
            {{ item.dhcp_message }}
          </v-chip>
          <span v-else class="text-disabled">&mdash;</span>
        </template>
        <template #item.peer="{ item }">
          <span class="monospace">{{ item.peer ?? "\u2014" }}</span>
        </template>
        <template #item.transaction_id="{ item }">
          <span class="monospace text-medium-emphasis">{{ item.transaction_id ?? "\u2014" }}</span>
        </template>
        <template #item.client_mac="{ item }">
          <span class="monospace">{{ item.client_mac ?? "\u2014" }}</span>
        </template>
        <template #item.reason="{ item }">
          <span class="reason">{{ item.reason ?? "\u2014" }}</span>
        </template>
        <template #expanded-row="{ columns, item }">
          <tr class="expanded-row">
            <td :colspan="columns.length">
              <v-sheet rounded="lg" color="background-100" class="pa-4 my-2">
                <div class="d-flex align-center ga-2 mb-2">
                  <v-icon icon="mdi-code-json" color="blush" size="20" />
                  <h4 class="text-subtitle-2">Event #{{ item.id }} &middot; packet / worker details</h4>
                </div>
                <p v-if="item.reason !== null" class="text-body-2 mb-3">{{ item.reason }}</p>
                <pre class="packet-details">{{ JSON.stringify(item.details, null, 2) }}</pre>
              </v-sheet>
            </td>
          </tr>
        </template>
      </v-data-table-server>
    </v-sheet>
  </section>
</template>

<script setup lang="ts">
import { onBeforeUnmount, reactive, ref, watch } from "vue";
import axios from "axios";
import { getDhcpLogs } from "@/services/dhcp";
import { useNotificationStore } from "@/stores/notification";
import type { DhcpLog, DhcpLogFilters } from "@/types/dhcp";

const notificationStore = useNotificationStore();
const logs = ref<DhcpLog[]>([]);
const total = ref(0);
const loading = ref(false);
const errorMessage = ref("");
const page = ref(1);
const itemsPerPage = ref(50);
const expanded = ref<string[]>([]);
const filters = reactive<{ client_mac: string | null; event: string | null }>({
  client_mac: null, event: null,
});
const appliedFilters = ref<DhcpLogFilters>({});
const clientMacOptions = ref<string[]>([]);

const eventStyles: Record<string, { color: string; icon: string }> = {
  worker_started: { color: "deep-purple-lighten-2", icon: "mdi-play-circle-outline" },
  worker_stopped: { color: "blue-grey-lighten-2", icon: "mdi-stop-circle-outline" },
  worker_failed: { color: "rose", icon: "mdi-alert-circle-outline" },
  request_received: { color: "blue-lighten-2", icon: "mdi-arrow-down" },
  reply_received: { color: "cyan-lighten-2", icon: "mdi-arrow-down-circle-outline" },
  reply_sent: { color: "teal-lighten-2", icon: "mdi-arrow-up" },
  request_ignored: { color: "amber-lighten-2", icon: "mdi-cancel" },
  packet_dropped: { color: "orange", icon: "mdi-package-down" },
  send_failed: { color: "rose", icon: "mdi-alert-outline" },
  processing_error: { color: "rose", icon: "mdi-alert-circle-outline" },
};
const eventLabel = (event: string) =>
  event.charAt(0).toUpperCase() + event.slice(1).replace(/_/g, " ");
const eventStyle = (event: string) =>
  eventStyles[event] ?? { color: "blue-grey-lighten-2", icon: "mdi-information-outline" };
const eventOptions = [
  { title: "All events", value: null },
  ...Object.keys(eventStyles).map(value => ({ title: eventLabel(value), value })),
];
const messageColor = (message: string) => {
  switch (message.toUpperCase()) {
    case "ACK": return "teal-lighten-2";
    case "NAK": return "rose";
    case "OFFER": return "cyan-lighten-2";
    case "DISCOVER": return "deep-purple-lighten-2";
    default: return "blue-lighten-2";
  }
};

const dateFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});
const formatTimestamp = (timestamp: string) => dateFormatter.format(new Date(timestamp));
const headers = [
  { title: "Time (Asia/Tokyo)", key: "timestamp", sortable: false },
  { title: "Interface", key: "interface", sortable: false },
  { title: "Event", key: "event", sortable: false },
  { title: "DHCP message", key: "dhcp_message", sortable: false },
  { title: "Peer", key: "peer", sortable: false },
  { title: "Transaction", key: "transaction_id", sortable: false },
  { title: "Client MAC", key: "client_mac", sortable: false },
  { title: "Reason", key: "reason", sortable: false },
];

let requestId = 0;
async function loadLogs() {
  const currentRequest = ++requestId;
  loading.value = true;
  errorMessage.value = "";
  logs.value = [];
  expanded.value = [];
  try {
    const result = await getDhcpLogs({
      ...appliedFilters.value,
      limit: itemsPerPage.value,
      offset: (page.value - 1) * itemsPerPage.value,
    });
    if (currentRequest !== requestId) return;
    logs.value = result.logs;
    total.value = result.total;
    clientMacOptions.value = [...new Set([
      ...clientMacOptions.value,
      ...result.logs.flatMap(log => log.client_mac === null ? [] : [log.client_mac]),
    ])].sort();
  } catch (error) {
    if (currentRequest !== requestId) return;
    let message = "Unable to load DHCP history.";
    if (axios.isAxiosError<{ error?: string; message?: string }>(error)) {
      const detail = error.response?.data?.error ?? error.response?.data?.message;
      if (typeof detail === "string") message += ` ${detail}`;
    }
    errorMessage.value = message;
    notificationStore.showError(message);
  } finally {
    if (currentRequest === requestId) loading.value = false;
  }
}

function applyFilters() {
  const next: DhcpLogFilters = {};
  const mac = filters.client_mac?.trim();
  if (mac) next.client_mac = mac;
  if (filters.event) next.event = filters.event;
  appliedFilters.value = next;
  // A page change triggers the table's options event; otherwise load explicitly.
  if (page.value === 1) loadLogs();
  else page.value = 1;
}

watch(() => [filters.client_mac, filters.event], (_value, _oldValue, onCleanup) => {
  const timeout = setTimeout(applyFilters, 300);
  onCleanup(() => clearTimeout(timeout));
});

onBeforeUnmount(() => { requestId++; });
</script>

<style scoped>
.dhcp-logs { min-width: 0; }
.monospace, .packet-details { font-family: monospace; }
.monospace, .timestamp, .event-chip { white-space: nowrap; }
.reason { display: block; min-width: 150px; max-width: 280px; overflow-wrap: anywhere; }
.packet-details { white-space: pre-wrap; overflow-wrap: anywhere; font-size: 12px; line-height: 1.7; }
</style>
