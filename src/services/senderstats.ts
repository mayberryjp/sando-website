import api from "./api";
import type { SenderStatsResponse } from "@/types/senderstats";

export const getSenderStats = async (): Promise<SenderStatsResponse> => {
  try {
    const response = await api.get<SenderStatsResponse>("/senderstats");
    return response.data;
  } catch (error) {
    console.error("Error fetching sender stats:", error);
    throw error;
  }
};
