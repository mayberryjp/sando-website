<template>
  <IgnoreList
    :ignore-list-items="tableItems"
    :loading="loading"
    :items-per-page="50"
    :no-data-text="errorMessage || 'No stale allow-list entries.'"
    show-cleanup-columns
    @refresh="loadEntries"
    @deleted="removeEntry"
  >
    <template #header>
      <div class="d-flex align-center">
        <h3>Allowlist Cleanup</h3>
        <v-spacer />
        <v-btn
          icon="mdi-refresh"
          variant="text"
          size="small"
          aria-label="Refresh allowlist cleanup"
          :loading="loading"
          @click="loadEntries"
        />
      </div>
      <v-divider class="my-4" />
    </template>
  </IgnoreList>
</template>

<script setup lang="ts">
import IgnoreList from "@/components/host-details/IgnoreList.vue";
import { computed, onMounted, ref } from "vue";
import { getStaleIgnoreListEntries } from "@/services/hosts";
import { useNotificationStore } from "@/stores/notification";
import type { StaleIgnoreListItem } from "@/types/alerts";

const entries = ref<StaleIgnoreListItem[]>([]);
const loading = ref(false);
const errorMessage = ref("");
const notificationStore = useNotificationStore();
const tableItems = computed(() => entries.value.map(item => ({
  ...item,
  id: item.ignorelist_id,
})));

const loadEntries = async () => {
  if (loading.value) return;
  loading.value = true;
  errorMessage.value = "";
  try {
    const { data } = await getStaleIgnoreListEntries();
    entries.value = data;
  } catch (error) {
    console.error("Error loading allowlist cleanup:", error);
    errorMessage.value = "Failed to load allow-list entries. Refresh to retry.";
    notificationStore.showError(errorMessage.value);
  } finally {
    loading.value = false;
  }
};

const removeEntry = (id: string) => {
  entries.value = entries.value.filter(item => item.ignorelist_id !== id);
};

onMounted(loadEntries);
</script>
