import api from "./api";
import type { DhcpLogsQuery, DhcpLogsResponse } from "@/types/dhcp";

export const getDhcpLogs = async (
  params: DhcpLogsQuery = {}
): Promise<DhcpLogsResponse> => {
  try {
    const response = await api.get<DhcpLogsResponse>("/dhcp/logs", { params });
    return response.data;
  } catch (error) {
    console.error("Error fetching DHCP logs:", error);
    throw error;
  }
};
