<template>
  <div>
  <p v-if="errorMessage" role="alert" class="text-error mb-3">{{ errorMessage }}</p>
  <IgnoreList
    :ignore-list-items="tableItems"
    :loading="loading || deleting"
    :items-per-page="50"
    :no-data-text="errorMessage || 'No stale allow-list entries.'"
    show-cleanup-columns
    @refresh="loadEntries"
    @deleted="removeEntry"
  >
    <template #header>
      <div class="d-flex align-center">
        <h3>Allowlist Cleanup<span v-if="!errorMessage"> ({{ entries.length }})</span></h3>
        <v-spacer />
        <v-btn
          color="error"
          variant="text"
          :disabled="loading || deleting || !!errorMessage || !entries.length"
          @click="confirmDialog = true"
        >Delete all eligible rules</v-btn>
        <v-btn
          icon="mdi-refresh"
          variant="text"
          size="small"
          aria-label="Refresh allowlist cleanup"
          :loading="loading"
          :disabled="deleting"
          @click="loadEntries"
        />
      </div>
      <v-divider class="my-4" />
    </template>
  </IgnoreList>
  <v-dialog v-model="confirmDialog" max-width="560" :persistent="deleting">
    <v-card>
      <v-card-title class="text-wrap">Delete all currently eligible ignore rules?</v-card-title>
      <v-card-text>
        This includes rules with no recorded activity and rules last seen more than
        30 days ago. Newly created rules with no recorded activity are included.
        Eligibility is checked again when deletion runs.
      </v-card-text>
      <v-card-actions>
        <v-spacer />
        <v-btn :disabled="deleting" @click="confirmDialog = false">Cancel</v-btn>
        <v-btn color="error" :loading="deleting" @click="deleteEntries">Delete all eligible rules</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
  </div>
</template>

<script setup lang="ts">
import IgnoreList from "@/components/host-details/IgnoreList.vue";
import { computed, onMounted, ref } from "vue";
import { getIgnoreListPolicy, getStaleIgnoreListEntries } from "@/services/hosts";
import { useNotificationStore } from "@/stores/notification";
import { useIgnoreListStore } from "@/stores/ignorelist";
import { isAxiosError } from "axios";
import type { StaleIgnoreListItem } from "@/types/alerts";

const entries = ref<StaleIgnoreListItem[]>([]);
const loading = ref(false);
const errorMessage = ref("");
const deleting = ref(false);
const confirmDialog = ref(false);
const notificationStore = useNotificationStore();
const ignoreListStore = useIgnoreListStore();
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

const deleteEntries = async () => {
  if (!confirmDialog.value || deleting.value || loading.value) return;
  deleting.value = true;
  try {
    let deletedCount: number;
    try {
      const { data } = await ignoreListStore.deleteStaleEntries();
      deletedCount = data.deleted_count;
    } catch (error) {
      console.error("Error deleting stale allow-list entries:", error);
      notificationStore.showError(
        isAxiosError<{ error?: string }>(error) && error.response?.data?.error
          ? error.response.data.error
          : "Failed to delete stale allow-list entries."
      );
      return;
    }
    confirmDialog.value = false;
    notificationStore.showSuccess(`Deleted ${deletedCount} stale allow-list ${deletedCount === 1 ? "entry" : "entries"}.`);
    await Promise.all([
      loadEntries(),
      getIgnoreListPolicy().catch(error => {
        console.error("Error refreshing allow-list policy after cleanup:", error);
        notificationStore.showError("Cleanup succeeded, but refreshing the allow-list policy failed.");
      }),
    ]);
  } finally {
    deleting.value = false;
  }
};

onMounted(loadEntries);
</script>
