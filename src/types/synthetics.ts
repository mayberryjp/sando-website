export interface SyntheticStat {
  protocol: "netflow" | "ipfix";
  hour: number;
  sent: number;
  processed: number;
  loss: number;
  loss_pct: number | null;
  min_latency_ms: number | null;
  avg_latency_ms: number | null;
  max_latency_ms: number | null;
}

export interface SyntheticsResponse {
  stats: SyntheticStat[];
}

export interface SyntheticsApiResponse {
  stats: (Omit<SyntheticStat, "hour"> & { hour: number | string })[];
}
