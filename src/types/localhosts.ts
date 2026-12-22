export interface Localhost {
  ip_address: string;
  connected_interface_name?: string | null;
  connected_network?: string | null;
  first_seen: string;
  original_flow: string;
  mac_address: string;
  mac_vendor: string;
  dhcp_hostname: string;
  dns_hostname: string;
  os_fingerprint: string;
  local_description: string;
  lease_hostname: string | null;
  lease_hwaddr: string | null;
  lease_clientid: string | null;
  icon: string;
  docker_host?: string | null;
  upstream_devices?: string[];
  tags: string| null;
  acknowledged: number;
  alerts_enabled: number;
  alert_if_offline: number;
  threat_score: number;
  management_link: string;
  last_dhcp_discover: string;
  last_seen: string | null;
  total_packets_src: number;
  total_packets_dst: number;
  total_bytes_src: number;
  total_bytes_dst: number;
  ip6_address: string;
  domain_name: string;
  whitelisted: number;
}

export type DockerHost = Pick<Localhost, "ip_address" | "local_description">;

export interface UpstreamDevice {
  ip_address: string | null;
  mac_address: string | null;
  local_description: string | null;
  icon: "FIREWALL" | "NETWORK_SWITCH" | "ROUTER" | "WIFI_ACCESS_POINT";
}
