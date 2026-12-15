<template>
  <v-sheet rounded="lg" color="#090c10">
    <slot name="header">
      <v-card-title class="d-flex align-center px-4 py-3">
        <span class="text-subtitle-1 text-sm-h6 text-md-h5">{{ title }}</span>
        <v-spacer></v-spacer>
        <v-btn
          v-if="showRefreshButton"
          icon="mdi-refresh"
          variant="text"
          size="small"
          @click="$emit('refresh')"
          :loading="loading"
        ></v-btn>
      </v-card-title>
      <v-divider></v-divider>
    </slot>

    <v-data-table
      :headers="headers"
      :items="ignoreListItems"
      :items-per-page="itemsPerPage"
      :no-data-text="noDataText"
      :loading="loading"
      :item-value="showCleanupColumns ? 'ignorelist_id' : 'id'"
      mobile-breakpoint="md"
      class="ignore-list-table app-table"
      density="compact"
    >
      <!-- Source IP Column -->
      <template v-slot:item.src_ip="{ item }">
        <span class="text-white">{{ endpointLabel(item.src_ip) }}</span>
        <v-chip
          v-if="!showCleanupColumns && currentHostIp && item.src_ip === currentHostIp"
          size="x-small"
          color="primary"
          variant="tonal"
          class="ms-2"
        >SELF</v-chip>
      </template>

      <!-- Dest IP Column -->
      <template v-slot:item.dst_ip="{ item }">
        <span class="text-white">{{ endpointLabel(item.dst_ip) }}</span>
        <v-chip
          v-if="!showCleanupColumns && currentHostIp && item.dst_ip === currentHostIp"
          size="x-small"
          color="primary"
          variant="tonal"
          class="ms-2"
        >SELF</v-chip>
      </template>

      <!-- Dest Port Column -->
      <template v-slot:item.dst_port="{ item }">
        <span class="text-white">{{ item.dst_port }}</span>
      </template>

      <!-- Protocol Column -->
      <template v-slot:item.protocol="{ item }">
        <span class="text-white">{{ getProtocolName(item.protocol) }}</span>
      </template>

      <!-- First Seen Column -->
      <template v-slot:item.first_seen="{ item }">
        <span class="date-column">{{ item.first_seen?.slice(0, 16) ?? "Not observed" }}</span>
      </template>
      
      <!-- Last Seen Column -->
      <template v-slot:item.last_seen="{ item }">
        <span class="date-column">{{ item.last_seen?.slice(0, 16) ?? "Not observed" }}</span>
      </template>

      <template v-slot:item.added="{ item }">
        <span class="date-column">{{ formatDate(item.added).slice(0, 10) }}</span>
      </template>

      <template v-slot:item.age="{ item }">
        <span class="date-column">{{ formatDaysAgo(item.added) }}</span>
      </template>

      <template v-slot:item.packets="{ item }">
        <span class="text-white">{{ item.packets }}</span>
      </template>

      <template v-slot:item.bytes="{ item }">
        <span class="text-white">{{ item.bytes }}</span>
      </template>

      <!-- Delete Column -->
      <template v-slot:item.delete="{ item }">
        <v-btn
          icon
          variant="text"
          size="small"
          color="error"
          @click="deleteIgnoreListItem(item)"
          :disabled="actionInProgress || loading"
          title="Delete Allow List Item"
        >
          <v-icon>mdi-close</v-icon>
        </v-btn>
      </template>
    </v-data-table>
  </v-sheet>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import type { IgnoreListTableItem } from "@/types/alerts";
import { deleteIgnoreListItem as apiDeleteIgnoreListItem } from "@/services/hosts";
import { formatDate, formatDaysAgo } from "@/utils/date";
import { getProtocolName } from "@/utils/protocol";
import { useNotificationStore } from "@/stores/notification";
import { useHostsStore } from "@/stores/hosts";

// Define props for the component
const props = withDefaults(defineProps<{
  ignoreListItems: IgnoreListTableItem[];
  title?: string;
  loading?: boolean;
  showRefreshButton?: boolean;
  itemsPerPage?: number;
  noDataText?: string;
  showCleanupColumns?: boolean;
  currentHostIp?: string;
}>(), {
  title: "Allow List",
  loading: false,
  itemsPerPage: 50,
});

// Define emits for the component
const emit = defineEmits<{
  (e: "refresh"): void;
  (e: "deleted", id: string): void;
}>();

// Default values for props
const actionInProgress = ref(false);

// Get notification store
const notificationStore = useNotificationStore();
const hostsStore = useHostsStore();
const descriptions = computed(() => new Map(hostsStore.localhosts.map(host => [
  host.ip_address, host.local_description?.trim(),
])));
const endpointLabel = (ip: string) => {
  const description = descriptions.value.get(ip);
  return description ? `${description} (${ip})` : ip;
};

// Table headers
const headers = computed(() => [
  { title: "Source IP", key: "src_ip", sortable: true },
  { title: "Dest IP", key: "dst_ip", sortable: true },
  { title: "Dest Port", key: "dst_port", sortable: true },
  { title: "Protocol", key: "protocol", sortable: true },
  ...(!props.showCleanupColumns
    ? [{ title: "First Seen", key: "first_seen", sortable: true }]
    : [
        { title: "Created", key: "added", sortable: true },
        {
          title: "Age",
          key: "age",
          value: "added",
          sortable: true,
          sort: (a: string | null, b: string | null) => (b ?? "").localeCompare(a ?? ""),
        },
      ]),
  { title: "Last Seen", key: "last_seen", sortable: true },
  ...(!props.showCleanupColumns
    ? [
        { title: "Packets", key: "packets", sortable: true },
        { title: "Bytes", key: "bytes", sortable: true },
      ]
    : []),
  {
    title: "Delete",
    key: "delete",
    align: "center" as const,
    sortable: false,
    width: "50px",
  },
]);

// Action handlers
const deleteIgnoreListItem = async (item: IgnoreListTableItem) => {
  if (actionInProgress.value || props.loading) return;
  actionInProgress.value = true;

  try {
    await apiDeleteIgnoreListItem(item.id);

    notificationStore.showSuccess("Allow list item deleted successfully");
    emit("deleted", item.id);

    // Refresh the data
    emit("refresh");
  } catch (error) {
    console.error("Error deleting allow list item:", error);
    notificationStore.showError("Failed to delete allow list item");
  } finally {
    actionInProgress.value = false;
  }
};
</script>

<style scoped>
/* Table theme + mobile stacking come from the shared `app-table` class. */

.ignore-list-table {
  color: #b1b8c0;
}

.date-column {
  color: #b1b8c0;
  font-weight: 500;
}

/* Desktop (>= md): scroll rather than wrap; below md cards wrap (app-table). */
@media (min-width: 960px) {
  :deep(.v-table__wrapper th),
  :deep(.v-table__wrapper td) {
    white-space: nowrap;
  }

  .date-column {
    white-space: nowrap;
    display: inline-block;
    min-width: 90px;
  }
}
</style>
