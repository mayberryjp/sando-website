import type { RouteRecordRaw } from "vue-router";
import AppLayout from "@/components/layout/AppLayout.vue";
import DashboardView from "@/views/DashboardView.vue";
import ExploreView from "@/views/ExploreView.vue";
import LiveFlowsView from "@/views/LiveFlowsView.vue";
import SettingsView from "@/views/SettingsView.vue";
import HostDetailsView from "@/views/HostDetailsView.vue";
import DocumentationView from "@/views/DocumentationView.vue";

const privateRoutes: RouteRecordRaw[] = [
  {
    path: "/",
    component: AppLayout,
    children: [
      { path: "", name: "dashboard", component: DashboardView },
      { path: "topology", name: "topology", component: () => import("@/views/TopologyView.vue") },
      { path: "live-flows", name: "liveFlows", component: LiveFlowsView },
      { path: "explore", name: "explore", component: ExploreView },
      ...[
        "home-network",
        "other-networks",
        "processes",
        "processing",
        "detections",
        "detection-fine-tuning",
        "config-notifications",
        "discovery",
        "filtering",
        "collaboration",
        "advanced",
      ].map((tab) => ({
        path: `settings/${tab}`,
        name: `settings-${tab}`,
        component: SettingsView,
        meta: { settingsTab: tab },
      })),
      {
        path: "settings",
        name: "settings",
        component: SettingsView,
        redirect: { name: "settings-home-network" },
        children: [
          {
            path: "sender-stats",
            name: "senderStats",
            meta: { settingsTab: "sender-stats" },
            component: () => import("@/components/settings/SenderStats.vue"),
          },
          {
            path: "allowlist-cleanup",
            name: "allowlistCleanup",
            meta: { settingsTab: "allowlist-cleanup" },
            component: () => import("@/components/settings/AllowlistCleanup.vue"),
          },
          {
            path: "dhcp-logs",
            name: "dhcpLogs",
            meta: { settingsTab: "dhcp-logs" },
            component: () => import("@/components/settings/DhcpLogs.vue"),
          },
          {
            path: "synthetics",
            name: "synthetics",
            meta: { settingsTab: "synthetics" },
            component: () => import("@/components/settings/Synthetics.vue"),
          },
        ],
      },
      { path: "host/:ip_address", name: "host", component: HostDetailsView },
      { path: "documentation", name: "documentation", component: DocumentationView },
    ],
  },
];

export default privateRoutes;
