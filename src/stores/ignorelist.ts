import { defineStore } from "pinia";
import { ref } from "vue";
import { deleteStaleIgnoreListEntries } from "@/services/hosts";

export const useIgnoreListStore = defineStore("ignorelist", () => {
  const cleanupRevision = ref(0);

  const deleteStaleEntries = async () => {
    const response = await deleteStaleIgnoreListEntries();
    cleanupRevision.value++;
    return response;
  };

  return { cleanupRevision, deleteStaleEntries };
});
