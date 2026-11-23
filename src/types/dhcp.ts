export interface DhcpLog {
  id: number;
  timestamp: string;
  interface: string | null;
  event: string;
  dhcp_message: string | null;
  peer: string | null;
  transaction_id: string | null;
  client_mac: string | null;
  reason: string | null;
  details: Record<string, unknown>;
}

export interface DhcpLogFilters {
  client_mac?: string;
  event?: string;
  transaction_id?: string;
  interface?: string;
}

export interface DhcpLogsQuery extends DhcpLogFilters {
  limit?: number;
  offset?: number;
}

export interface DhcpLogsResponse {
  logs: DhcpLog[];
  total: number;
  limit: number | null;
  offset: number;
}
