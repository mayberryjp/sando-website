import api from "./api";
import type { SyntheticsApiResponse, SyntheticsResponse } from "@/types/synthetics";

export const getSynthetics = async (): Promise<SyntheticsResponse> => {
  try {
    const response = await api.get<SyntheticsApiResponse>("/synthetics");
    return {
      stats: response.data.stats.map(stat => {
        const hour = typeof stat.hour === "number"
          ? stat.hour
          : Date.parse(stat.hour.replace(" ", "T")) / 1000;
        if (!Number.isFinite(hour) || Number.isNaN(new Date(hour * 1000).getTime())) {
          throw new Error(`Invalid synthetic hour: ${stat.hour}`);
        }
        return { ...stat, hour };
      }),
    };
  } catch (error) {
    console.error("Error fetching synthetics:", error);
    throw error;
  }
};
