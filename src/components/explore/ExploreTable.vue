<template>
  <v-sheet
    rounded="lg"
    color="#0d1117 !important"
    class="explore-table-sheet"
  >
    <v-card-title class="d-flex align-center px-4 py-3">
      <span class="text-subtitle-1 text-sm-h6 text-md-h5">Network Flows</span>
      <v-spacer></v-spacer>
      <v-btn
        icon="mdi-refresh"
        variant="text"
        size="small"
        @click="$emit('refresh')"
        :loading="loading"
      ></v-btn>
    </v-card-title>
    <v-divider></v-divider>

    <v-data-table-server
      v-model:items-per-page="itemsPerPage"
      v-model:sort-by="sortBy"
      :headers="headers"
      :items="sortedData"
      :items-length="totalItems || 0"
      :loading="loading"
      :no-data-text="'No flows found'"
      mobile-breakpoint="md"
      class="explore-table app-table"
      density="compact"
      @update:options="handleOptionsUpdate"
      :items-per-page-options="[itemsPerPage]"
    >
      <!-- Protocol Column -->
      <template v-slot:item.protocol="{ item }">
        <span class="text-caption">{{ getProtocolName(item.protocol) }}</span>
      </template>

      <!-- IP Address formatting -->
      <template v-slot:item.src_ip="{ item }">
        <div>{{ item.src_ip }}</div>
      </template>

      <template v-slot:item.dst_ip="{ item }">
        <div>{{ item.dst_ip }}</div>
      </template>

      <template v-slot:item.max_last_seen="{ item }">
        {{ formatDate(item.max_last_seen) }}
      </template>

      <!-- Bytes with formatting -->
      <template v-slot:item.sum_bytes="{ item }">
        {{ formatBytes(item.sum_bytes) }}
      </template>

      <template v-slot:item.sum_packets="{ item }">
        {{ item.sum_packets }}
      </template>

      <template v-slot:item.sum_times_seen="{ item }">
        <v-chip
          size="small"
          :color="getTimesSeenColor(item.sum_times_seen)"
          text-color="white"
          class="text-caption"
        >
          {{ item.sum_times_seen }}
        </v-chip>
      </template>

      <template v-slot:item.src_dns="{ item }">
        <span class="details-ellipsis" :title="getSourceDetails(item)">
          {{ getSourceDetails(item) }}
        </span>
      </template>

      <template v-slot:item.dst_dns="{ item }">
        <span class="details-ellipsis" :title="getDestinationDetails(item)">
          {{ getDestinationDetails(item) }}
        </span>
      </template>
    </v-data-table-server>
  </v-sheet>
</template>

<script lang="ts" setup>
import { computed, ref } from "vue";
import type { ExploreFlow } from "@/types/explore";
import { getProtocolName } from "@/utils/protocol";
import { formatDate } from "@/utils/date";
import { formatBytes } from "@/utils/filesize";

const props = defineProps<{
  data: ExploreFlow[];
  loading: boolean;
  totalItems?: number;
}>();

const emit = defineEmits<{
  (e: "changePage", page: number): void;
  (e: "changeItemsPerPage", itemsPerPage: number): void;
  (e: "refresh"): void;
}>();

const itemsPerPage = ref(100);
const sortBy = ref<{ key: string; order?: boolean | "asc" | "desc" }[]>([]);

const headers = computed(() => [
  { title: "Source IP", key: "src_ip", sortable: true },
  { title: "Source Details", key: "src_dns", sortable: true },
  { title: "Destination IP", key: "dst_ip", sortable: true },
  { title: "Destination Details", key: "dst_dns", sortable: true },
  { title: "Dest Port", key: "dst_port", sortable: true },
  { title: "Protocol", key: "protocol", sortable: true },
  { title: "Last Seen", key: "max_last_seen", sortable: true },
  { title: "Packets", key: "sum_packets", sortable: true },
  { title: "Bytes", key: "sum_bytes", sortable: true },
  { title: "Times Seen", key: "sum_times_seen", sortable: true },
] satisfies { title: string; key: keyof ExploreFlow; sortable: boolean }[]);

const getSortValue = (item: ExploreFlow, key: keyof ExploreFlow) => {
  if (key === "src_dns") return getSourceDetails(item);
  if (key === "dst_dns") return getDestinationDetails(item);
  if (key === "protocol") return getProtocolName(item.protocol);
  return item[key];
};

const sortedData = computed(() => {
  const sort = sortBy.value[0];
  const header = headers.value.find(header => header.key === sort?.key);
  if (!sort || !header) return props.data;

  const direction = sort.order === "desc" ? -1 : 1;
  return [...props.data].sort((a, b) => {
    const left = getSortValue(a, header.key);
    const right = getSortValue(b, header.key);
    const comparison = typeof left === "number" && typeof right === "number"
      ? left - right
      : String(left ?? "").localeCompare(String(right ?? ""), undefined, {
          numeric: true,
          sensitivity: "base",
        });
    return comparison * direction;
  });
});

const currentPage = ref(1);

const handleOptionsUpdate = ({
  page,
  itemsPerPage: newItemsPerPage,
}: {
  page: number;
  itemsPerPage: number;
}) => {
  if (newItemsPerPage !== itemsPerPage.value) {
    itemsPerPage.value = newItemsPerPage;
    emit("changeItemsPerPage", newItemsPerPage);
  }
  if (page !== currentPage.value) {
    currentPage.value = page;
    emit("changePage", page - 1); // v-data-table-server uses 1-based pages, convert to 0-based
  }
};

// Get color based on times seen
const getTimesSeenColor = (timesSeen: number) => {
  if (timesSeen <= 1) return "blue";
  if (timesSeen <= 5) return "amber-darken-2";
  return "red";
};

const getSourceDetails = (item: ExploreFlow) => {
  return (
    item.src_sandoname?.trim() ||
    item.src_dns?.trim() ||
    item.src_isp?.trim() ||
    item.src_country?.trim() ||
    ""
  );
};

const getDestinationDetails = (item: ExploreFlow) => {
  return (
    item.dst_sandoname?.trim() ||
    item.dst_dns?.trim() ||
    item.dst_isp?.trim() ||
    item.dst_country?.trim() ||
    ""
  );
};
</script>

<style scoped>
/* No outer padding — the AppLayout container provides the page inset, and the
   card title / table cells provide their own. Matches the dashboard alerts table
   so both tables align consistently. */
.explore-table-sheet {
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.08);
}

.explore-table {
  width: 100%;
}

:deep(.v-data-table) {
  background-color: transparent !important;
}

:deep(.v-data-table__tr) {
  cursor: pointer;
}

:deep(.v-data-table__tr:hover) {
  background-color: rgba(255, 255, 255, 0.05) !important;
}

/* Desktop / landscape-tablet (>= md): keep cells on one line with ellipsis.
   Below md the table renders as stacked cards (app-table), so these nowrap
   rules are dropped to let card values wrap naturally. */
@media (min-width: 960px) {
  :deep(.v-data-table__td) {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .details-ellipsis {
    display: inline-block;
    max-width: 200px; /* ~50 characters in monospace, adjust as needed */
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    vertical-align: bottom;
  }
}
</style>
