export const updateWhitelisted = async (ip_address: string, whitelisted: number) => {
  try {
    const response = await api.put(`localhosts/${ip_address}/whitelisted-enabled`, { whitelisted });
    return response;
  } catch (error) {
    console.error("Error updating whitelisted status:", error);
    throw error;
  }
};
export const updateAlertIfOffline = async (
  ip_address: string,
  alert_if_offline: boolean
) => {
  try {
    const response = await api.put(`localhosts/${ip_address}/alert-if-offline`, {
      alert_if_offline,
    });
    return response;
  } catch (error) {
    console.error("Error updating alert-if-offline status:", error);
    throw error;
  }
};
import api from "./api";
import type { DockerHost, UpstreamDevice } from "@/types/localhosts";
import type { IgnoreListItem, IgnoreListPolicyItem, StaleIgnoreListItem } from "@/types/alerts";

const ignoreListPolicyCache = new Map<string, {
  data: IgnoreListPolicyItem[];
  etag?: string;
}>();

export const getIgnoreListPolicy = async () => {
  const backend = api.defaults.baseURL ?? "";
  const cached = ignoreListPolicyCache.get(backend);
  try {
    const response = await api.get<IgnoreListPolicyItem[]>("ignorelist", {
      headers: cached?.etag ? { "If-None-Match": cached.etag } : {},
      validateStatus: status => status === 200 || status === 304,
    });
    if (response.status === 304) {
      if (!cached) throw new Error("Ignore-list policy returned 304 without a cached body.");
      return cached.data;
    }
    ignoreListPolicyCache.set(backend, {
      data: response.data,
      etag: response.headers.etag,
    });
    return response.data;
  } catch (error) {
    console.error("Error fetching ignore list policy:", error);
    throw error;
  }
};

export const getLocalhosts = async () => {
  try {
    const response = await api.get("localhosts");
    return response;
  } catch (error) {
    console.error("Error fetching localhosts:", error);
    throw error;
  }
};

export const getDockerHosts = async () => {
  try {
    return await api.get<DockerHost[]>("localhosts/docker-hosts");
  } catch (error) {
    console.error("Error fetching Docker hosts:", error);
    throw error;
  }
};

export const getUpstreamDevices = async () => {
  try {
    return await api.get<UpstreamDevice[]>("localhosts/upstream-devices");
  } catch (error) {
    console.error("Error fetching upstream devices:", error);
    throw error;
  }
};

export const getAvailableIp = async (network: string) => {
  try {
    const response = await api.get<{ ip_address: string }>("localhosts/available-ip", {
      params: { network },
    });
    if (typeof response.data?.ip_address !== "string" || !response.data.ip_address.trim()) {
      throw new Error("Available IP lookup returned no IP address.");
    }
    return response;
  } catch (error) {
    console.error("Error fetching available IP address:", error);
    throw error;
  }
};

export const getLocalhostDetail = async (ip_address: string) => {
  try {
    const response = await api.get(`localhosts/${ip_address}`);
    return response;
  } catch (error) {
    console.error("Error fetching localhosts:", error);
    throw error;
  }
};

export const getLocalhostTraffic = async (ip_address: string) => {
  try {
    const response = await api.get(`trafficstats/${ip_address}`);
    return response;
  } catch (error) {
    console.error("Error fetching localhosts:", error);
    throw error;
  }
};

export const deleteHost = async (ip_address: string) => {
  try {
    const response = await api.delete(`localhosts/${ip_address}`);
    return response;
  } catch (error) {
    console.error("Error deleting host:", error);
    throw error;
  }
};

export const updateHost = async (
  ip_address: string,
  hostData: Partial<{
    local_description: string;
    tags: string;
    icon: string;
    alerts_enabled: number;
    management_link: string;
    domain_name: string;
    docker_host: string | null;
    upstream_devices: string[];
  }>
) => {
  try {
    const response = await api.put(`localhosts/${ip_address}`, hostData);
    return response;
  } catch (error) {
    console.error("Error updating host:", error);
    throw error;
  }
};

export const getDeviceCategories = async () => {
  try {
    const response = await api.get("devices");
    return response;
  } catch (error) {
    console.error("Error fetching device categories:", error);
    throw error;
  }
};

export const autoClassifyDevice = async (ip_address: string) => {
  try {
    const response = await api.get(`classify/${ip_address}`);
    return response;
  } catch (error) {
    console.error("Error auto-classifying device:", error);
    throw error;
  }
};

export const getLocalhostIgnoreList = async (ip_address: string) => {
  try {
    const response = await api.get<IgnoreListItem[]>(`ignorelist/ip/${ip_address}`);
    return response;
  } catch (error) {
    console.error("Error fetching host ignore list:", error);
    throw error;
  }
};

export const deleteIgnoreListItem = async (allowlistId: string) => {
  try {
    const response = await api.delete(`ignorelist/${allowlistId}`);
    return response;
  } catch (error) {
    console.error("Error deleting ignore list item:", error);
    throw error;
  }
};

export const getStaleIgnoreListEntries = async () => {
  try {
    return await api.get<StaleIgnoreListItem[]>("ignorelist/stale");
  } catch (error) {
    console.error("Error fetching stale ignore list entries:", error);
    throw error;
  }
};

export const deleteStaleIgnoreListEntries = async () => {
  try {
    const response = await api.delete<{ message: string; deleted_count: number }>(
      "ignorelist/stale"
    );
    return response;
  } catch (error) {
    console.error("Error deleting stale ignore list entries:", error);
    throw error;
  }
};

export const addLocalhostTag = async (ip_address: string, tag: string) => {
  try {
    const response = await api.put(`localhosttags/${ip_address}`, {
      tag: tag,
    });
    return response;
  } catch (error) {
    console.error("Error adding tag to localhost:", error);
    throw error;
  }
};

export const removeLocalhostTag = async (ip_address: string, tag: string) => {
  try {
    const response = await api.delete(`localhosttags/${ip_address}`, {
      data: { tag: tag },
    });
    return response;
  } catch (error) {
    console.error("Error removing tag from localhost:", error);
    throw error;
  }
};
