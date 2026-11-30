import type { SenderStat } from "@/types/senderstats";

export const HOUR_MS = 60 * 60 * 1000;
export const senderKey = (stat: Pick<SenderStat, "sender_ip" | "collector">) =>
  `${stat.sender_ip} / ${stat.collector}`;

export function senderHourWindow(now: number): number[] {
  const currentHour = Math.floor(now / HOUR_MS) * HOUR_MS;
  return Array.from({ length: 100 }, (_, index) => currentHour - (99 - index) * HOUR_MS);
}

