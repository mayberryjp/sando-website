import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { compileScript, parse } from "@vue/compiler-sfc";
import * as vue from "vue";
import { createPinia, defineStore, setActivePinia } from "pinia";
import { createMemoryHistory, createRouter } from "vue-router";
import ts from "typescript";

const loadModule = (source, imports) => {
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  });
  const exports = {};
  runInNewContext(outputText, {
    exports,
    require: (name) => {
      assert.ok(name in imports, `Unexpected import: ${name}`);
      return imports[name];
    },
    console,
  });
  return exports;
};

const readSource = (path) =>
  readFileSync(new URL(path, import.meta.url), "utf8");

const alerts = Array.from({ length: 153 }, (_, index) => ({
  id: `detection-${String(index + 1).padStart(3, "0")}`,
  ip_address: "192.0.2.1",
  category: `Detection ${index + 1}`,
  flow: '["192.0.2.1","198.51.100.1",12345,443,6]',
  enrichment_1: "",
  enrichment_2: "",
  times_seen: 1,
  first_seen: new Date(
    Date.now() - (index < 151 ? Math.floor(index / 2) * 1000 : (index - 150) * 120 * 3600000)
  ).toISOString(),
  last_seen: new Date(Date.now() - (153 - index) * 1000).toISOString(),
  acknowledged: false,
  local_description: "",
}));

test("retrieves and stores the full ordered array without server-side slicing", async () => {
  const requests = [];
  const service = loadModule(readSource("../src/services/alerts.ts"), {
    "./api": {
      default: {
        async get(...args) {
          requests.push(args);
          return { data: alerts };
        },
      },
    },
    axios: {},
    "@/utils/port": {},
  });
  setActivePinia(createPinia());
  const { useHostsStore } = loadModule(readSource("../src/stores/hosts.ts"), {
    "@/services/alerts": service,
    "@/services/hosts": {},
    pinia: { defineStore },
    vue: { ...vue, onMounted() {} },
  });
  const hosts = useHostsStore();
  await hosts.fetchRecentAlerts();

  assert.equal(requests.length, 1);
  assert.equal(requests[0].length, 1);
  assert.equal(requests[0][0], "/alerts/recent");
  assert.equal(hosts.alertsRecent.length, 153);
  assert.deepEqual(hosts.alertsRecent.map(alert => alert.id), alerts.map(alert => alert.id));
});

test("detection filters default to all-time unacknowledged and combine with time ranges", () => {
  const { descriptor } = parse(
    readSource("../src/components/dashboard/RecentAlerts.vue")
  );
  const script = compileScript(descriptor, { id: "detections-test" });
  const component = loadModule(script.content, {
    vue,
    "@/services/alerts": {},
    "@/utils/date": {},
    "@/utils/protocol": {},
    "@/stores/notification": { useNotificationStore: () => ({}) },
  }).default;
  const mixedAlerts = vue.reactive([
    ...alerts.map(alert => ({ ...alert })),
    { ...alerts[0], id: "ack-recent", acknowledged: true },
    { ...alerts[152], id: "ack-old", acknowledged: true },
    { ...alerts[0], id: "invalid-date", first_seen: "invalid" },
  ]);
  const state = component.setup(
    { alerts: mixedAlerts, showTimeFilter: true, showAcknowledgementFilter: true },
    { expose() {} }
  );

  assert.equal(state.itemsPerPage, 50);
  assert.equal(state.selectedTimeFilter.value, "all");
  assert.equal(state.selectedAcknowledgementFilter.value, "unacknowledged");
  assert.equal(state.filteredAlerts.value.length, 154);
  assert.equal(state.filteredAlerts.value.at(-1).id, "invalid-date");

  state.selectedTimeFilter.value = "48h";
  assert.equal(state.filteredAlerts.value.length, 151);
  assert.equal(state.filteredAlerts.value[100].id, "detection-101");
  assert.equal(state.filteredAlerts.value[150].id, "detection-151");

  state.selectedTimeFilter.value = "7d";
  assert.equal(state.filteredAlerts.value.length, 152);
  state.selectedTimeFilter.value = "14d";
  assert.equal(state.filteredAlerts.value.length, 153);
  state.selectedAcknowledgementFilter.value = "acknowledged";
  assert.deepEqual(Array.from(state.filteredAlerts.value, alert => alert.id), ["ack-recent", "ack-old"]);
  state.selectedTimeFilter.value = "48h";
  assert.deepEqual(Array.from(state.filteredAlerts.value, alert => alert.id), ["ack-recent"]);
  state.selectedAcknowledgementFilter.value = "all";
  assert.equal(state.filteredAlerts.value.length, 152);
  state.selectedTimeFilter.value = "all";
  assert.equal(state.filteredAlerts.value.length, 156);

  const unfiltered = component.setup(
    { alerts: mixedAlerts, showTimeFilter: false },
    { expose() {} }
  );
  assert.equal(unfiltered.filteredAlerts.value.length, 156);
});

test("acknowledging moves a detection between filters only after a successful update", async () => {
  const { descriptor } = parse(readSource("../src/components/dashboard/RecentAlerts.vue"));
  const script = compileScript(descriptor, { id: "acknowledgement-filter-test" });
  let rejectUpdate = false;
  const requests = [];
  const errors = [];
  const component = loadModule(script.content, {
    vue,
    "@/services/alerts": {
      async acknowledgeAlert(id, acknowledged) {
        requests.push([id, acknowledged]);
        if (rejectUpdate) throw new Error("Update failed");
      },
    },
    "@/utils/date": {},
    "@/utils/protocol": {},
    "@/stores/notification": { useNotificationStore: () => ({
      showSuccess() {}, showError: message => errors.push(message),
    }) },
  }).default;
  const detection = vue.reactive({ ...alerts[0] });
  const state = component.setup(
    { alerts: vue.reactive([detection]), showTimeFilter: true, showAcknowledgementFilter: true },
    { expose() {}, emit() {} }
  );
  await state.acknowledgeAlert(detection);
  assert.equal(state.filteredAlerts.value.length, 0);
  state.selectedAcknowledgementFilter.value = "acknowledged";
  assert.equal(state.filteredAlerts.value.length, 1);
  rejectUpdate = true;
  await state.acknowledgeAlert(detection);
  assert.equal(state.filteredAlerts.value.length, 1);
  assert.equal(detection.acknowledged, true);
  assert.equal(errors.length, 1);
  rejectUpdate = false;
  await state.acknowledgeAlert(detection);
  assert.equal(state.filteredAlerts.value.length, 0);
  state.selectedAcknowledgementFilter.value = "unacknowledged";
  assert.equal(state.filteredAlerts.value.length, 1);
  assert.deepEqual(requests, [
    [detection.id, true], [detection.id, false], [detection.id, false],
  ]);
});

const loadSettings = (service, notifications = {}, routing = {}) => {
  const { descriptor } = parse(readSource("../src/views/SettingsView.vue"));
  const script = compileScript(descriptor, { id: "inbound-settings-test" });
  const imports = {
    vue: { ...vue, onMounted() {} },
    "vue-router": { useRoute: () => ({}), useRouter: () => ({}), ...routing },
    vuetify: { useDisplay: () => ({ lgAndUp: vue.ref(true) }) },
    "@/services/settings": service,
    "@/stores/notification": { useNotificationStore: () => ({
      showSuccess() {}, showError() {}, ...notifications,
    }) },
  };
  for (const match of script.content.matchAll(/from ["'](@\/components\/[^"']+)["']/g)) {
    imports[match[1]] = { default: {} };
  }
  return loadModule(script.content, imports).default.setup({}, { expose() {} });
};

test("every settings tab restores from its URL and tab navigation follows browser history", async () => {
  const source = readSource("../src/router/routes/privateRoutes.ts");
  const imports = {};
  for (const match of source.matchAll(/from ["'](@\/[^"']+\.vue)["']/g)) {
    imports[match[1]] = { default: {} };
  }
  const routes = loadModule(
    source.replace(/\(\) => import\("[^"]+"\)/g, "({})"),
    imports
  ).default;
  const tabs = Array.from(readSource("../src/views/SettingsView.vue")
    .matchAll(/<v-tab value="([^"]+)"/g), match => match[1]);
  const createSettingsRouter = () => createRouter({ history: createMemoryHistory(), routes });
  const setup = router => loadSettings({}, {}, {
    useRoute: () => vue.reactive({
      get meta() { return router.currentRoute.value.meta; },
    }),
    useRouter: () => router,
  });
  for (const tab of tabs) {
    const router = createSettingsRouter();
    await router.push(`/settings/${tab}`);
    const state = setup(router);
    assert.equal(state.activeTab.value, tab);
    assert.equal(router.currentRoute.value.matched[0].path, "/");
  }

  const router = createSettingsRouter();
  await router.push({ name: "settings" });
  const state = setup(router);
  assert.equal(router.currentRoute.value.path, "/settings/home-network");
  assert.equal(state.activeTab.value, "home-network");
  const selectTab = async tab => {
    const navigated = new Promise(resolve => {
      const remove = router.afterEach(() => { remove(); resolve(); });
    });
    state.activeTab.value = tab;
    await navigated;
    assert.equal(router.currentRoute.value.path, `/settings/${tab}`);
    assert.equal(state.activeTab.value, tab);
  };
  await selectTab("dhcp-logs");
  await selectTab("detections");
  const navigateHistory = async direction => {
    const navigated = new Promise(resolve => {
      const remove = router.afterEach(() => { remove(); resolve(); });
    });
    router[direction]();
    await navigated;
  };
  await navigateHistory("back");
  assert.equal(state.activeTab.value, "dhcp-logs");
  await navigateHistory("forward");
  assert.equal(state.activeTab.value, "detections");
});

test("inbound checkboxes follow outbound and normalize absent, numeric, and string settings", async () => {
  let value;
  const state = loadSettings({
    async getConfigurations() {
      return { data: value === undefined ? [] : [{ key: "NewInboundDetection", value }] };
    },
  });
  for (const input of [undefined, 0, "0", 1, "1", 2, "2", 3, "3"]) {
    value = input;
    await state.fetchConfigurations();
    const settings = state.groupedConfigurations.value.Detections;
    const index = settings.findIndex(item => item.key === "NewInboundDetection");
    assert.equal(settings[index - 1].key, "NewOutboundDetection");
    const setting = settings[index];
    assert.deepEqual([setting.alert, setting.notify, setting.reNotify],
      [Number(input ?? 0) >= 1, Number(input ?? 0) >= 2, Number(input ?? 0) >= 3]);
  }
});

test("inbound saves numeric checkbox levels and confirms persistence before success", async () => {
  const requests = [];
  const successes = [];
  const errors = [];
  let persisted;
  let omit = false;
  const service = {
    async updateConfiguration(payload) {
      requests.push(["POST", payload]);
      persisted = String(payload.value);
    },
    async getConfigurations() {
      requests.push(["GET"]);
      return { data: omit ? [] : [{ key: "NewInboundDetection", value: persisted }] };
    },
  };
  const state = loadSettings(service, {
    showSuccess: message => successes.push(message),
    showError: message => errors.push(message),
  });
  for (let level = 0; level <= 3; level++) {
    const setting = state.groupedConfigurations.value.Detections
      .find(item => item.key === "NewInboundDetection");
    Object.assign(setting, { alert: level >= 1, notify: level >= 2, reNotify: level >= 3 });
    await state.updateDetectionValue(setting);
    assert.equal(requests.at(-2)[0], "POST");
    assert.equal(requests.at(-2)[1].value, level);
    assert.equal(requests.at(-1)[0], "GET");
    assert.equal(successes.length, level + 1);
    const refreshed = loadSettings(service);
    await refreshed.fetchConfigurations();
    assert.equal(refreshed.groupedConfigurations.value.Detections
      .find(item => item.key === "NewInboundDetection").reNotify, level === 3);
  }
  omit = true;
  await state.updateDetectionValue({ key: "NewInboundDetection", alert: true, notify: true });
  assert.equal(successes.length, 4);
  assert.equal(errors.length, 1);
  assert.equal(state.updatingConfigs.value.NewInboundDetection, false);
});

test("management networks load, save as arrays, and clear without changing other text settings", async () => {
  let persisted;
  const requests = [];
  const service = {
    async getConfigurations() {
      return { data: persisted === undefined ? [] : [{ key: "ManagementNetworks", value: persisted }] };
    },
    async updateConfiguration(payload) {
      requests.push(payload);
      if (payload.key === "ManagementNetworks") persisted = payload.value;
    },
  };
  const state = loadSettings(service);
  const getSetting = () => state.groupedConfigurations.value["Detection Fine Tuning"]
    .find(item => item.key === "ManagementNetworks");
  await state.fetchConfigurations();
  assert.equal(getSetting().value, "");
  for (const [input, expected] of [
    [" 10.3.20.13/32 , 10.4.20.0/24 ", ["10.3.20.13/32", "10.4.20.0/24"]],
    ["   ", []],
  ]) {
    const setting = getSetting();
    setting.value = input;
    await state.updateConfigurationValue(setting);
    assert.deepEqual(JSON.parse(JSON.stringify(requests.at(-1))), {
      key: "ManagementNetworks", value: expected,
    });
    const refreshed = loadSettings(service);
    await refreshed.fetchConfigurations();
    assert.equal(refreshed.groupedConfigurations.value["Detection Fine Tuning"]
      .find(item => item.key === "ManagementNetworks").value, expected.join(", "));
  }
  await state.updateConfigurationValue({
    key: "ApprovedDhcpServersList", value: "10.3.20.13,10.4.20.1",
  });
  assert.equal(requests.at(-1).value, "10.3.20.13,10.4.20.1");
});

test("rejected management networks show an error without reporting success or replacing saved values", async () => {
  const successes = [];
  const errors = [];
  const state = loadSettings({
    async getConfigurations() {
      return { data: [{ key: "ManagementNetworks", value: ["10.4.20.0/24"] }] };
    },
    async updateConfiguration() {
      throw Object.assign(new Error("Invalid networks"), { response: { status: 400 } });
    },
  }, {
    showSuccess: message => successes.push(message),
    showError: message => errors.push(message),
  });
  await state.fetchConfigurations();
  const setting = state.groupedConfigurations.value["Detection Fine Tuning"]
    .find(item => item.key === "ManagementNetworks");
  setting.value = "10.4.20.0/99";
  await state.updateConfigurationValue(setting);
  assert.equal(successes.length, 0);
  assert.equal(errors.length, 1);
  assert.equal(state.updatingConfigs.value.ManagementNetworks, false);
  assert.deepEqual(Array.from(state.configurations.value.ManagementNetworks), ["10.4.20.0/24"]);
});

test("inbound allowlist actions preserve direction and exact rules omit ephemeral source ports", async () => {
  const requests = [];
  const errors = [];
  const events = [];
  const { descriptor } = parse(readSource("../src/components/dashboard/RecentAlerts.vue"));
  const script = compileScript(descriptor, { id: "inbound-ignorelist-test" });
  const component = loadModule(script.content, {
    vue,
    "@/services/alerts": { async addToWhitelist(payload) { requests.push(payload); } },
    "@/utils/date": {},
    "@/utils/protocol": {},
    "@/stores/notification": { useNotificationStore: () => ({
      showSuccess() {}, showError: message => errors.push(message),
    }) },
  }).default;
  const state = component.setup({ alerts: [] }, {
    expose() {}, emit: (...args) => events.push(args),
  });
  const inbound = {
    ...alerts[0],
    category: "New inbound connection detected",
    ip_address: "10.0.20.13",
    flow: '["10.3.20.13","10.0.20.13",60000,5555,17]',
  };
  await state.whitelistExactFlow(inbound);
  assert.deepEqual(JSON.parse(JSON.stringify(requests[0])), {
    ignorelist_id: "AllowExactFlow",
    src_ip: "10.3.20.13", dst_ip: "10.0.20.13", dst_port: 5555, protocol: 17,
  });
  await state.whitelistExactFlow({
    ...inbound, flow: '["10.3.20.13","10.0.20.13",61000,5555,17]',
  });
  assert.deepEqual(requests[1], requests[0]);
  await state.whitelistSourceToPort(inbound);
  assert.equal(requests[2].src_ip, "10.3.20.13");
  assert.equal(requests[2].dst_ip, "*");
  await state.whitelistSourceToDestination(inbound);
  assert.equal(requests[3].src_ip, "10.3.20.13");
  assert.equal(requests[3].dst_ip, "10.0.20.13");
  assert.equal(requests[3].dst_port, "*");

  const eventCount = events.length;
  for (const action of ["whitelistExactFlow", "whitelistSourceToPort",
    "whitelistSourceToDestination", "whitelistAsLocalServerExposed"]) {
    await state[action]({ ...inbound, flow: '["10.3.20.13","10.0.20.13",60000,5555]' });
  }
  assert.equal(requests.length, 4);
  assert.equal(errors.length, 4);
  assert.equal(events.length, eventCount);
  assert.equal(state.actionInProgress.value, false);

  await state.whitelistExactFlow(alerts[0]);
  assert.equal(requests[4].ignorelist_id, `IgnoreList_${alerts[0].id}_Flow`);
  assert.equal(requests[4].src_ip, alerts[0].ip_address);
});
