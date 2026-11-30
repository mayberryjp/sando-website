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
      { path: "live-flows", name: "liveFlows", component: LiveFlowsView },
      { path: "explore", name: "explore", component: ExploreView },
      {
        path: "settings",
        name: "settings",
        component: SettingsView,
        children: [
          {
            path: "sender-stats",
            name: "senderStats",
            component: () => import("@/components/settings/SenderStats.vue"),
          },
          {
            path: "allowlist-cleanup",
            name: "allowlistCleanup",
            component: () => import("@/components/settings/AllowlistCleanup.vue"),
          },
          {
            path: "dhcp-logs",
            name: "dhcpLogs",
            component: () => import("@/components/settings/DhcpLogs.vue"),
          },
          {
            path: "synthetics",
            name: "synthetics",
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
