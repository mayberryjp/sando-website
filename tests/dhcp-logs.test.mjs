import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { compileScript, parse } from "@vue/compiler-sfc";
import * as vue from "vue";
import { createMemoryHistory, createRouter } from "vue-router";
import ts from "typescript";

const readSource = path => readFileSync(new URL(path, import.meta.url), "utf8");
const loadModule = (source, imports) => {
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  });
  const exports = {};
  runInNewContext(outputText, {
    exports, console, Intl, setTimeout, clearTimeout,
    require: name => {
      assert.ok(name in imports, `Unexpected import: ${name}`);
      return imports[name];
    },
  });
  return exports;
};
const log = {
  id: 42, timestamp: "2026-11-23T10:03:27.123+09:00",
  interface: null, event: "reply_sent", dhcp_message: "ACK", peer: null,
  transaction_id: "0e5c33f4", client_mac: null, reason: null,
  details: { options: { 12: "686f7374" }, lease_time: 3600 },
};
const result = { logs: [log], total: 153, limit: 50, offset: 0 };

function setup(getDhcpLogs) {
  const errors = [];
  let unmount;
  const { descriptor } = parse(readSource("../src/components/settings/DhcpLogs.vue"));
  const script = compileScript(descriptor, { id: "dhcp-test" });
  const scope = vue.effectScope();
  const component = loadModule(script.content, {
    vue: { ...vue, onBeforeUnmount(fn) { unmount = fn; } },
    axios: { default: { isAxiosError: error => error.isAxiosError === true } },
    "@/services/dhcp": { getDhcpLogs },
    "@/stores/notification": { useNotificationStore: () => ({
      showError: message => errors.push(message),
    }) },
  }).default;
  return {
    state: scope.run(() => component.setup({}, { expose() {} })), errors,
    unmount: () => { scope.stop(); unmount(); },
  };
}

test("DHCP Logs inherits the full-width settings layout while host pages retain the sidebar", () => {
  const componentImports = Object.fromEntries([
    "@/components/layout/AppLayout.vue",
    "@/views/DashboardView.vue",
    "@/views/ExploreView.vue",
    "@/views/LiveFlowsView.vue",
    "@/views/SettingsView.vue",
    "@/views/HostDetailsView.vue",
    "@/views/DocumentationView.vue",
  ].map(name => [name, { default: {} }]));
  const routes = loadModule(readSource("../src/router/routes/privateRoutes.ts"), componentImports).default;
  const router = createRouter({ history: createMemoryHistory(), routes });
  const route = vue.reactive({ matched: [] });
  const { descriptor } = parse(readSource("../src/components/layout/AppLayout.vue"));
  const script = compileScript(descriptor, { id: "layout-test" });
  const layout = loadModule(script.content, {
    vue,
    "vue-router": { useRoute: () => route },
    "@/components/layout/AppHeader.vue": { default: {} },
    "@/components/dashboard/HostList.vue": { default: {} },
    "@/constants/navigation": { navItems: [], githubLink: {} },
    "@/stores/ui": { useUiStore: () => ({}) },
  }).default;
  const state = layout.setup({}, { expose() {} });

  for (const [path, fullWidth] of [
    ["/settings", true], ["/settings/dhcp-logs", true],
    ["/settings/home-network", true], ["/settings/detections", true],
    ["/settings/config-notifications", true], ["/settings/advanced", true],
    ["/settings/allowlist-cleanup", true],
    ["/settings/sender-stats", true],
    ["/settings/synthetics", true],
    ["/explore", true], ["/documentation", true],
    ["/", false], ["/live-flows", false], ["/host/10.0.0.1", false],
    ["/settings/dhcp-logs", true], ["/", false],
  ]) {
    route.matched = router.resolve(path).matched;
    assert.equal(state.fullWidthRoute.value, fullWidth, path);
    if (path === "/settings/allowlist-cleanup") {
      assert.equal(router.resolve(path).name, "allowlistCleanup");
    }
    if (path === "/settings/sender-stats") {
      assert.equal(router.resolve(path).name, "senderStats");
    }
    if (path === "/settings/synthetics") {
      assert.equal(router.resolve(path).name, "synthetics");
    }
  }
});

test("DHCP service passes exact filters and pagination, including limit zero, and propagates failures", async () => {
  const requests = [];
  const failure = new Error("database unavailable");
  const service = loadModule(readSource("../src/services/dhcp.ts"), {
    "./api": { default: { async get(path, options) {
      requests.push({ path, params: options.params });
      if (options.params.offset === 99) throw failure;
      return { data: result };
    } } },
  });
  const query = {
    client_mac: "98:17:3c:a6:86:28", event: "reply_sent",
    transaction_id: "0E5C33F4", interface: "VLAN30", limit: 0, offset: 0,
  };
  assert.equal(await service.getDhcpLogs(query), result);
  assert.equal(requests[0].path, "/dhcp/logs");
  assert.deepEqual(requests[0].params, query);
  await service.getDhcpLogs();
  assert.equal(Object.keys(requests[1].params).length, 0);
  await assert.rejects(service.getDhcpLogs({ offset: 99 }), error => error === failure);
});

test("two filters apply automatically, reset pagination, and clear without action buttons", async () => {
  const requests = [];
  const { state, unmount } = setup(async query => { requests.push(query); return result; });
  const settleFilters = async () => {
    await vue.nextTick();
    await new Promise(resolve => setTimeout(resolve, 350));
  };
  await state.loadLogs();
  assert.equal(requests[0].limit, 50);
  assert.equal(requests[0].offset, 0);
  assert.equal(state.total.value, 153);
  assert.equal(state.logs.value[0].interface, null);
  assert.deepEqual(state.logs.value[0].details, log.details);

  state.filters.client_mac = " 98:17:3c:a6:86:28 ";
  state.filters.event = "reply_sent";
  await settleFilters();
  assert.deepEqual({ ...requests.at(-1) }, {
    client_mac: "98:17:3c:a6:86:28", event: "reply_sent",
    limit: 50, offset: 0,
  });
  state.page.value = 3;
  await state.loadLogs();
  assert.equal(requests.at(-1).offset, 100);
  assert.equal(state.total.value, 153);
  assert.equal(state.page.value, 3);

  state.filters.event = "send_failed";
  await settleFilters();
  assert.equal(state.page.value, 1);
  await state.loadLogs(); // The table emits update:options when page resets.
  assert.equal(requests.at(-1).offset, 0);
  assert.equal(requests.at(-1).event, "send_failed");
  state.filters.event = null;
  await settleFilters();
  assert.equal(requests.at(-1).event, undefined);
  assert.equal(requests.at(-1).client_mac, "98:17:3c:a6:86:28");
  state.filters.client_mac = null;
  await settleFilters();
  assert.deepEqual({ ...requests.at(-1) }, { limit: 50, offset: 0 });
  state.filters.client_mac = "pending";
  await vue.nextTick();
  const count = requests.length;
  unmount();
  await new Promise(resolve => setTimeout(resolve, 350));
  assert.equal(requests.length, count);
});

test("latest request wins and failures are visible, retryable, and not empty success", async () => {
  const pending = [];
  const { state, errors, unmount } = setup(() => new Promise((resolve, reject) => {
    pending.push({ resolve, reject });
  }));
  const old = state.loadLogs();
  const latest = state.loadLogs();
  pending[1].resolve(result);
  await latest;
  pending[0].resolve({ ...result, logs: [], total: 0 });
  await old;
  assert.equal(state.logs.value[0].id, 42);
  assert.equal(state.total.value, 153);

  const failed = state.loadLogs();
  pending[2].reject({
    isAxiosError: true, response: { data: { error: "Invalid client_mac" } },
  });
  await failed;
  assert.match(state.errorMessage.value, /Invalid client_mac/);
  assert.equal(errors.length, 1);
  assert.equal(state.logs.value.length, 0);
  assert.equal(state.loading.value, false);
  const retry = state.loadLogs();
  pending[3].resolve(result);
  await retry;
  assert.equal(state.errorMessage.value, "");
  assert.equal(state.logs.value.length, 1);

  const abandoned = state.loadLogs();
  unmount();
  pending[4].reject(new Error("late failure"));
  await abandoned;
  assert.equal(errors.length, 1);
});

test("timestamps display in Tokyo and only server-observed events are offered", () => {
  const { state, unmount } = setup(async () => result);
  assert.equal(state.formatTimestamp(log.timestamp), "23/11/2026, 10:03:27");
  assert.equal(state.formatTimestamp("2026-11-23T01:03:27.123Z"), "23/11/2026, 10:03:27");
  assert.ok(state.eventOptions.some(option => option.value === "reply_sent"));
  assert.ok(!state.eventOptions.some(option => option.value?.includes("forward")));
  unmount();
});
