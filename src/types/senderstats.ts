export type SenderCollector = "netflow" | "ipfix";

export interface SenderStat {
  sender_ip: string;
  collector: SenderCollector;
  timestamp: string;
  packet_count: number;
  flow_count: number;
  error_count: number;
}

export interface SenderStatsResponse {
  stats: SenderStat[];
}

