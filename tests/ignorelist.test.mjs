import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { isAxiosError } from "axios";
import { compileScript, parse } from "@vue/compiler-sfc";
import * as vue from "vue";
import { renderToString } from "vue/server-renderer";

const loadModule = (path, imports = {}, source = readFileSync(new URL(path, import.meta.url), "utf8")) => {
  const { outputText } = ts.transpileModule(
    source,
    { compilerOptions: { module: ts.ModuleKind.CommonJS } }
  );
  const exports = {};
  runInNewContext(outputText, {
    exports,
    require: (name) => {
      assert.ok(name in imports, `Unexpected import: ${name}`);
      return imports[name];
    },
    console: { error() {} },
  });
  return exports;
};

  const staleEntries = [
    {
      ignorelist_id: "example-old-rule", src_ip: "10.0.20.4", dst_ip: "*",
      dst_port: 443, protocol: 6, added: "2026-10-01 08:00:00", enabled: 1,
      last_seen: "2026-10-20 12:00:00", reason: "inactive",
      times_seen: 12, packets: 240, bytes: 153600,
    },
    {
      ignorelist_id: "example-unseen-rule", src_ip: "10.0.20.0", dst_ip: "8.8.8.8",
      dst_port: 53, protocol: 17, added: "2026-11-29 09:00:00", enabled: 1,
      last_seen: null, reason: "unknown_last_seen",
      times_seen: 0, packets: 0, bytes: 0,
    },
    {
      ignorelist_id: "example-unknown-date-rule", src_ip: "*", dst_ip: "10.0.20.10",
      dst_port: "*", protocol: 6, added: null, enabled: 0,
      last_seen: null, reason: "unknown_last_seen",
      times_seen: 13, packets: 250, bytes: 154600,
    },
  ];

  const loadComponent = (path, imports, inlineTemplate = false) => {
    const { descriptor } = parse(readFileSync(new URL(path, import.meta.url), "utf8"));
    const script = compileScript(descriptor, { id: "ignorelist-test", inlineTemplate });
    return loadModule(path, imports, script.content).default;
  };

  test("stale service uses GET without filters and preserves the response and failures", async () => {
    let fail = false;
    const failure = new Error("Unavailable");
    const requests = [];
    const service = loadModule("../src/services/hosts.ts", {
      "./api": { default: { async get(...args) {
        requests.push(args);
        if (fail) throw failure;
        return { data: staleEntries };
      } } },
    });
    assert.equal((await service.getStaleIgnoreListEntries()).data, staleEntries);
    assert.deepEqual(requests[0], ["ignorelist/stale"]);
    fail = true;
    await assert.rejects(service.getStaleIgnoreListEntries(), error => error === failure);
  });

  test("cleanup displays every returned rule and refresh failures preserve data and notify", async () => {
    let fail = false;
    let calls = 0;
    let mounted;
    const errors = [];
    const component = loadComponent("../src/components/settings/AllowlistCleanup.vue", {
      vue: { ...vue, onMounted(fn) { mounted = fn; } },
      "@/components/host-details/IgnoreList.vue": { default: {} },
      "@/services/hosts": { async getStaleIgnoreListEntries() {
        calls++;
        if (fail) throw new Error("Unavailable");
        return { data: staleEntries };
      } },
      "@/stores/ignorelist": { useIgnoreListStore: () => ({}) },
      axios: { isAxiosError },
      "@/stores/notification": { useNotificationStore: () => ({
        showError: message => errors.push(message),
      }) },
    });
    const state = component.setup({}, { expose() {} });
    await mounted();
    assert.equal(calls, 1);
    assert.deepEqual(Array.from(state.tableItems.value, item => item.id),
      staleEntries.map(item => item.ignorelist_id));
    assert.equal(state.tableItems.value[1].last_seen, null);
    assert.equal(state.tableItems.value[2].added, null);
    assert.equal(state.tableItems.value[2].enabled, 0);
    assert.equal(state.tableItems.value[2].dst_port, "*");
    assert.deepEqual(Array.from(state.tableItems.value, item => [
      item.times_seen, item.packets, item.bytes,
    ]), [[12, 240, 153600], [0, 0, 0], [13, 250, 154600]]);

    state.removeEntry("example-unseen-rule");
    fail = true;
    await state.loadEntries();
    assert.deepEqual(Array.from(state.tableItems.value, item => item.id),
      ["example-old-rule", "example-unknown-date-rule"]);
    assert.equal(errors.length, 1);
    assert.match(state.errorMessage.value, /Failed to load/);
    assert.equal(state.loading.value, false);

    fail = false;
    await state.loadEntries();
    assert.equal(state.tableItems.value.length, 3);
    assert.equal(state.errorMessage.value, "");
  });

  test("shared table keeps host columns, reacts to loading, and deletes cleanup rules by API ID", async () => {
    const requests = [];
    const events = [];
    const errors = [];
    let fail = false;
    const hosts = vue.reactive({ localhosts: [] });
    const component = loadComponent("../src/components/host-details/IgnoreList.vue", {
      vue,
      "@/stores/hosts": { useHostsStore: () => hosts },
      "@/services/hosts": { async deleteIgnoreListItem(id) {
        requests.push(id);
        if (fail) throw new Error("Unavailable");
      } },
      "@/utils/date": loadModule("../src/utils/date.ts"),
      "@/utils/protocol": { getProtocolName: value => value },
      "@/stores/notification": { useNotificationStore: () => ({
        showSuccess() {},
        showError: message => errors.push(message),
      }) },
    });
    const props = vue.reactive({ ignoreListItems: [], loading: false, showCleanupColumns: false });
    const state = component.setup(props, {
      expose() {},
      emit: (...args) => events.push(args),
    });
    const keys = () => Array.from(state.headers.value, header => header.key);
    assert.ok(!keys().includes("id"));
    assert.ok(keys().includes("first_seen"));
    assert.ok(!keys().includes("times_seen"));
    assert.ok(keys().includes("packets"));
    assert.ok(keys().includes("bytes"));
    assert.ok(!keys().includes("added"));
    assert.ok(!keys().includes("age"));
    props.showCleanupColumns = true;
    assert.ok(!keys().includes("id"));
    assert.ok(keys().includes("added"));
    assert.ok(keys().includes("age"));
    assert.ok(!keys().includes("reason"));
    assert.ok(!keys().includes("enabled"));
    assert.ok(!keys().includes("times_seen"));
    assert.ok(!keys().includes("packets"));
    assert.ok(!keys().includes("bytes"));
    assert.equal(state.endpointLabel("10.0.20.4"), "10.0.20.4");
    hosts.localhosts = [
      { ip_address: "10.0.20.4", local_description: " Workstation " },
      { ip_address: "10.0.20.10", local_description: "NAS" },
      { ip_address: "10.0.20.0", local_description: "   " },
    ];
    assert.equal(state.endpointLabel("10.0.20.4"), "Workstation (10.0.20.4)");
    assert.equal(state.endpointLabel("10.0.20.10"), "NAS (10.0.20.10)");
    assert.equal(state.endpointLabel("10.0.20.0"), "10.0.20.0");
    assert.equal(state.endpointLabel("8.8.8.8"), "8.8.8.8");
    assert.equal(state.endpointLabel("*"), "*");
    hosts.localhosts[0].local_description = "Desktop";
    assert.equal(state.endpointLabel("10.0.20.4"), "Desktop (10.0.20.4)");

    const item = { ...staleEntries[2], id: staleEntries[2].ignorelist_id };
    props.loading = true;
    await state.deleteIgnoreListItem(item);
    assert.equal(requests.length, 0);
    props.loading = false;
    await state.deleteIgnoreListItem(item);
    assert.deepEqual(requests, ["example-unknown-date-rule"]);
    assert.deepEqual(events, [["deleted", "example-unknown-date-rule"], ["refresh"]]);

    events.length = 0;
    fail = true;
    await state.deleteIgnoreListItem(item);
    assert.equal(events.length, 0);
    assert.equal(errors.length, 1);
    assert.equal(state.actionInProgress.value, false);
  });

test("policy cache preserves exact validators, replaces 200 bodies, and is scoped to the backend", async () => {
  const first = [{ ignorelist_id: "first", dst_port: 0 }];
  const second = [{ ignorelist_id: "second", dst_port: "*" }];
  const replies = [
    { status: 200, data: first, headers: { etag: '"policy-1"' } },
    { status: 304, get data() { throw new Error("304 has no body"); } },
    { status: 200, data: second, headers: { etag: '"policy-2"' } },
    { status: 200, data: [], headers: {} },
    { status: 304, get data() { throw new Error("304 has no body"); } },
    { status: 200, data: [], headers: {} },
  ];
  const requests = [];
  const api = {
    defaults: { baseURL: "https://first.example/api" },
    async get(url, config) {
      requests.push({ url, config });
      return replies.shift();
    },
  };
  const service = loadModule("../src/services/hosts.ts", { "./api": { default: api } });
  assert.equal(await service.getIgnoreListPolicy(), first);
  assert.equal(requests[0].config.headers["If-None-Match"], undefined);
  assert.equal(await service.getIgnoreListPolicy(), first);
  assert.equal(requests[1].config.headers["If-None-Match"], '"policy-1"');
  assert.equal(requests[1].config.validateStatus(304), true);
  assert.equal(requests[1].config.validateStatus(500), false);
  assert.equal(await service.getIgnoreListPolicy(), second);
  api.defaults.baseURL = "https://second.example/api";
  assert.equal((await service.getIgnoreListPolicy()).length, 0);
  assert.equal(requests[3].config.headers["If-None-Match"], undefined);
  api.defaults.baseURL = "https://first.example/api";
  assert.equal(await service.getIgnoreListPolicy(), second);
  assert.equal(requests[4].config.headers["If-None-Match"], '"policy-2"');
  await service.getIgnoreListPolicy();
  assert.equal(requests[5].config.headers["If-None-Match"], '"policy-2"');
});

test("uncached policy requests are unconditional, and failures do not create a cache body", async () => {
  let calls = 0;
  const failure = new Error("Unavailable");
  const service = loadModule("../src/services/hosts.ts", {
    "./api": { default: {
      defaults: { baseURL: "https://example/api" },
      async get(url, config) {
        assert.equal(config.headers["If-None-Match"], undefined);
        calls++;
        if (calls === 1) throw failure;
        if (calls === 2) return { status: 304 };
        return { status: 200, data: [], headers: {} };
      },
    } },
  });
  await assert.rejects(service.getIgnoreListPolicy(), error => error === failure);
  await assert.rejects(service.getIgnoreListPolicy(), /without a cached body/);
  assert.equal((await service.getIgnoreListPolicy()).length, 0);
  await service.getIgnoreListPolicy();
});

test("policy 304 never prevents independent host activity and preview refreshes", async () => {
  let policyCalls = 0;
  let activityCalls = 0;
  let previewCalls = 0;
  const service = loadModule("../src/services/hosts.ts", {
    "./api": { default: {
      defaults: { baseURL: "https://example/api" },
      async get(url) {
        if (url === "ignorelist") {
          return policyCalls++ === 0
            ? { status: 200, data: [], headers: { etag: '"same-policy"' } }
            : { status: 304 };
        }
        if (url === "ignorelist/ip/10.0.20.4") {
          activityCalls++;
          return { data: [{
            id: "own-rule", times_seen: activityCalls === 1 ? 0 : 2,
            packets: activityCalls === 1 ? 0 : 10,
            bytes: activityCalls === 1 ? 0 : 1000,
            first_seen: "2026-11-25 09:00:00",
            last_seen: activityCalls === 1 ? null : "2026-12-01 10:30:00",
          }] };
        }
        assert.equal(url, "ignorelist/stale");
        return { data: previewCalls++ === 0 ? staleEntries : [] };
      },
    } },
  });
  await service.getIgnoreListPolicy();
  const initialActivity = (await service.getLocalhostIgnoreList("10.0.20.4")).data[0];
  assert.equal(initialActivity.last_seen, null);
  assert.equal(initialActivity.times_seen, 0);
  assert.equal(initialActivity.packets, 0);
  assert.equal(initialActivity.bytes, 0);
  assert.equal((await service.getStaleIgnoreListEntries()).data.length, 3);
  await service.getIgnoreListPolicy();
  const activity = (await service.getLocalhostIgnoreList("10.0.20.4")).data[0];
  assert.equal(activity.times_seen, 2);
  assert.equal(activity.packets, 10);
  assert.equal(activity.bytes, 1000);
  assert.equal(activity.first_seen, "2026-11-25 09:00:00");
  assert.equal(activity.last_seen, "2026-12-01 10:30:00");
  assert.equal((await service.getStaleIgnoreListEntries()).data.length, 0);
});

test("bulk service sends no body and cleanup store notifies visible hosts only on success", async () => {
  const requests = [];
  let fail = false;
  const service = loadModule("../src/services/hosts.ts", {
    "./api": { default: { async delete(...args) {
      requests.push(args);
      if (fail) throw new Error("Unavailable");
      return { data: { deleted_count: 0 } };
    } } },
  });
  const { useIgnoreListStore } = loadModule("../src/stores/ignorelist.ts", {
    vue,
    pinia: { defineStore: (name, setup) => setup },
    "@/services/hosts": service,
  });
  const store = useIgnoreListStore();
  assert.equal((await store.deleteStaleEntries()).data.deleted_count, 0);
  assert.deepEqual(requests[0], ["ignorelist/stale"]);
  assert.equal(store.cleanupRevision.value, 1);
  fail = true;
  await assert.rejects(store.deleteStaleEntries(), /Unavailable/);
  assert.equal(store.cleanupRevision.value, 1);
});

test("bulk cleanup requires confirmation, reports actual zero, and refreshes preview and policy", async () => {
  const successes = [];
  const errors = [];
  let deletes = 0;
  let previews = 0;
  let policies = 0;
  let failDelete = false;
  let failPreview = false;
  let failPolicy = false;
  const component = loadComponent("../src/components/settings/AllowlistCleanup.vue", {
    vue: { ...vue, onMounted() {} },
    axios: { isAxiosError },
    "@/components/host-details/IgnoreList.vue": { default: {} },
    "@/services/hosts": {
      async getStaleIgnoreListEntries() {
        previews++;
        if (failPreview) throw new Error("Preview unavailable");
        return { data: previews === 1 ? staleEntries : [] };
      },
      async getIgnoreListPolicy() {
        policies++;
        if (failPolicy) throw new Error("Policy unavailable");
        return [];
      },
    },
    "@/stores/ignorelist": { useIgnoreListStore: () => ({
      async deleteStaleEntries() {
        deletes++;
        if (failDelete) throw {
          isAxiosError: true,
          response: { data: { error: "Failed to delete stale ignorelist entries" } },
        };
        return { data: { deleted_count: 0 } };
      },
    }) },
    "@/stores/notification": { useNotificationStore: () => ({
      showError: message => errors.push(message),
      showSuccess: message => successes.push(message),
    }) },
  });
  const state = component.setup({}, { expose() {} });
  await state.loadEntries();
  await state.deleteEntries();
  assert.equal(deletes, 0);
  state.confirmDialog.value = true;
  await state.deleteEntries();
  assert.equal(successes[0], "Deleted 0 stale allow-list entries.");
  assert.equal(state.tableItems.value.length, 0);
  assert.equal(state.confirmDialog.value, false);
  assert.equal(previews, 2);
  assert.equal(policies, 1);

  failDelete = true;
  state.confirmDialog.value = true;
  await state.deleteEntries();
  assert.equal(successes.length, 1);
  assert.equal(errors.at(-1), "Failed to delete stale ignorelist entries");
  assert.equal(previews, 2);
  assert.equal(policies, 1);
  assert.equal(state.confirmDialog.value, true);
  assert.equal(state.deleting.value, false);

  failDelete = false;
  failPreview = true;
  failPolicy = true;
  await state.deleteEntries();
  assert.equal(successes.length, 2);
  assert.match(state.errorMessage.value, /Failed to load/);
  assert.ok(errors.some(message => /Cleanup succeeded.*policy failed/.test(message)));
});

test("tables render endpoint labels and clocks, with rule counters only on host tables", async () => {
  const dates = loadModule("../src/utils/date.ts");
  const component = loadComponent("../src/components/host-details/IgnoreList.vue", {
    vue,
    "@/stores/hosts": { useHostsStore: () => ({ localhosts: [
      { ip_address: "10.0.20.4", local_description: "Workstation" },
      { ip_address: "10.0.20.10", local_description: "NAS" },
    ] }) },
    "@/services/hosts": { deleteIgnoreListItem() {} },
    "@/utils/date": {
      ...dates,
      formatDaysAgo: value => dates.formatDaysAgo(value, new Date(2026, 10, 6, 7, 54)),
    },
    "@/utils/protocol": { getProtocolName: value => value },
    "@/stores/notification": { useNotificationStore: () => ({}) },
  }, true);
  const render = async (items, showCleanupColumns = false, currentHostIp) => {
    const app = vue.createSSRApp(component, { ignoreListItems: items, showCleanupColumns, currentHostIp });
    app.component("v-data-table", {
      props: ["headers", "items", "itemValue"],
      setup(props, { slots }) {
        assert.equal(props.itemValue, showCleanupColumns ? "ignorelist_id" : "id");
        return () => vue.h("table", [
          ...props.headers.map(header => vue.h("th", header.title)),
          ...props.items.map(item => vue.h("tr", props.headers.map(header =>
            vue.h("td", slots[`item.${header.key}`]?.({ item }))
          ))),
        ]);
      },
    });
    for (const name of ["v-sheet", "v-card-title", "v-spacer", "v-btn", "v-divider", "v-icon"]) {
      app.component(name, { setup: (_, { slots }) => () => vue.h("div", slots.default?.()) });
    }
    app.component("v-chip", { setup: (_, { slots }) => () => vue.h("span", slots.default?.()) });
    return renderToString(app);
  };
  const html = await render([
    { id: "observed", src_ip: "10.0.20.4", dst_ip: "*", dst_port: 0, protocol: 1,
      times_seen: 2, packets: 10, bytes: 1000,
      first_seen: "2026-11-25 23:59:59", last_seen: "2026-12-01 00:00:01" },
    { id: "unobserved", times_seen: 0, packets: 0, bytes: 0, first_seen: null, last_seen: null },
    { id: "overlapping", src_ip: "10.0.20.4", dst_ip: "10.0.20.10",
      times_seen: 2, packets: 10, bytes: 1000,
      first_seen: "2026-11-25 23:59:59", last_seen: "2026-12-01 00:00:01" },
    { id: "observed-with-zero-counters", times_seen: 0, packets: 0, bytes: 0,
      first_seen: "2026-11-25 23:59:59", last_seen: "2026-12-01 00:00:01" },
  ]);
  assert.ok(html.includes('class="date-column">2026-11-25 23:59</span>'));
  assert.ok(html.includes('class="date-column">2026-12-01 00:00</span>'));
  assert.ok(!html.includes("2026-11-25 23:59:59"));
  assert.ok(!html.includes("2026-12-01 00:00:01"));
  assert.equal(html.match(/Not observed/g)?.length, 2);
  assert.ok(!html.includes("Server local time"));
  assert.ok(!html.includes("Allow List ID"));
  assert.ok(!html.includes("observed-with-zero-counters"));
  assert.ok(html.includes("<th>First Seen</th>"));
  assert.ok(html.includes("<th>Last Seen</th>"));
  assert.ok(html.includes("Workstation (10.0.20.4)"));
  assert.ok(html.includes("NAS (10.0.20.10)"));
  assert.ok(html.includes('class="text-white">0</span>'));
  const counterCells = (packets, bytes) =>
    [packets, bytes].map(value => `<td><span class="text-white">${value}</span></td>`).join("");
  assert.equal(html.split(counterCells(10, 1000)).length - 1, 2);
  assert.equal(html.split(counterCells(0, 0)).length - 1, 2);
  assert.ok(!html.includes("<th>Flows</th>"));
  for (const label of ["Packets", "Bytes"]) {
    assert.ok(html.includes(`<th>${label}</th>`));
  }
  const cleanup = await render(staleEntries.map(item => ({
    ...item,
    id: item.ignorelist_id,
  })), true);
  assert.ok(cleanup.includes("Workstation (10.0.20.4)"));
  assert.ok(cleanup.includes("NAS (10.0.20.10)"));
  assert.ok(!cleanup.includes("Allow List ID"));
  assert.ok(!cleanup.includes("example-old-rule"));
  assert.ok(!cleanup.includes("Server local time"));
  assert.ok(cleanup.includes("<th>Last Seen</th>"));
  assert.ok(cleanup.includes("<th>Created</th>"));
  assert.ok(cleanup.includes("<th>Age</th>"));
  assert.ok(!cleanup.includes("<th>Reason</th>"));
  assert.ok(cleanup.includes('class="date-column">2026-10-01</span>'));
  assert.ok(cleanup.includes('class="date-column">36d ago</span>'));
  assert.ok(cleanup.includes(
    '<td><span class="date-column">-</span></td><td><span class="date-column">-</span></td>'
  ));
  assert.ok(cleanup.includes('class="date-column">2026-10-20 12:00</span>'));
  assert.ok(!cleanup.includes("2026-10-20 12:00:00"));
  assert.ok(cleanup.includes('class="text-white">8.8.8.8</span>'));
  assert.ok(cleanup.includes('class="text-white">*</span>'));
  assert.ok(!cleanup.includes("Disabled"));
  assert.ok(!cleanup.includes("Added (Server local time)"));
  assert.ok(!cleanup.includes("2026-10-01 08:00:00"));
  assert.ok(!cleanup.includes("No recorded activity"));
  assert.ok(!cleanup.includes("No observed matches for more than 30 days"));
  assert.ok(!cleanup.includes("No flow history"));
  for (const label of ["Flows", "Packets", "Bytes"]) {
    assert.ok(!cleanup.includes(`<th>${label}</th>`));
  }
  assert.ok(!cleanup.includes(counterCells(240, 153600)));
  assert.ok(!cleanup.includes(counterCells(0, 0)));
  assert.ok(!cleanup.includes(counterCells(250, 154600)));

  const directionItems = [
    { ...staleEntries[0], id: "source", src_ip: "10.0.20.4", dst_ip: "10.0.20.10" },
    { ...staleEntries[0], id: "destination", src_ip: "10.0.20.10", dst_ip: "10.0.20.4" },
    { ...staleEntries[0], id: "both", src_ip: "10.0.20.4", dst_ip: "10.0.20.4" },
    { ...staleEntries[0], id: "wildcard", src_ip: "*", dst_ip: "10.0.20.10" },
  ];
  const directionHtml = await render(directionItems, false, "10.0.20.4");
  const endpointMarkers = Array.from(directionHtml.matchAll(/<tr>(.*?)<\/tr>/g), row =>
    Array.from(row[1].matchAll(/<td>(.*?)<\/td>/g), cell =>
      cell[1].includes("SELF")
    ).slice(0, 2)
  );
  assert.deepEqual(endpointMarkers, [[true, false], [false, true], [true, true], [false, false]]);
  assert.ok(!(await render(directionItems)).includes("SELF"));
  assert.ok(!(await render(directionItems, true, "10.0.20.4")).includes("SELF"));
  const otherHostHtml = await render(directionItems, false, "10.0.20.10");
  assert.match(otherHostHtml, /NAS \(10\.0\.20\.10\)<\/span>.*?SELF/);
});
const dates = loadModule("../src/utils/date.ts");

test("creation ages show compact calendar-day labels and handle unknown dates", () => {
  const now = new Date(2026, 10, 30, 7, 54);
  assert.equal(dates.formatDaysAgo("2026-10-25 23:59:59", now), "36d ago");
  assert.equal(dates.formatDaysAgo("2026-11-30 00:00:00", now), "0d ago");
  assert.equal(dates.formatDaysAgo("2026-12-01 00:00:00", now), "in 1d");
  for (const value of [null, undefined, "", " ", "invalid", "2026-02-30 00:00:00"]) {
    assert.equal(dates.formatDaysAgo(value, now), "-");
  }
});

test("cleanup last-seen dates show calendar-day age without shifting the recorded date", () => {
  const now = new Date(2026, 10, 30, 7, 54);
  assert.equal(dates.formatDateWithDaysAgo("2026-10-31 23:59:59", now), "2026-10-31 (30d ago)");
  assert.equal(dates.formatDateWithDaysAgo("2026-11-30 00:00:00", now), "2026-11-30 (0d ago)");
  assert.equal(dates.formatDateWithDaysAgo("2026-12-01 00:00:00", now), "2026-12-01 (in 1d)");
  assert.equal(dates.formatDateWithDaysAgo("2024-02-29 12:00:00", new Date(2024, 2, 1)), "2024-02-29 (1d ago)");
  for (const value of [null, undefined, "", " "]) {
    assert.equal(dates.formatDateWithDaysAgo(value, now), "-");
  }
  assert.equal(dates.formatDateWithDaysAgo("2026-02-30 00:00:00", now), "2026-02-30");
});

const ports = loadModule("../src/utils/port.ts");
const invalidPorts = [
  undefined, null, "", " ", "\t", -1, 65536, 1.5, true, false,
  "1.0", "1.5", "invalid", "0x10", "1e2", [], {}, NaN, Infinity,
];

test("normalizes literal zero, decimal integers, and explicit wildcard", () => {
  for (const [input, expected] of [
    [0, 0], ["0", 0], [443, 443], ["443", 443],
    [65535, 65535], ["65535", 65535], ["*", "*"],
  ]) {
    assert.equal(ports.normalizeRulePort(input), expected);
  }
});

test("rejects missing and invalid ports without coercing them to zero", () => {
  for (const input of invalidPorts) {
    assert.throws(() => ports.normalizeRulePort(input), /must be an integer/);
  }
});

const createService = (post) => loadModule("../src/services/alerts.ts", {
  "./api": { default: { post } },
  axios: { isAxiosError },
  "@/utils/port": ports,
});

const payload = {
  ignorelist_id: "IgnoreList_10.4.60.13_10.4.20.17_1_0_NewOutboundDetection_Flow",
  src_ip: "10.4.60.13",
  dst_ip: "10.4.20.17",
  dst_port: 0,
  protocol: 1,
};

test("submits numeric zero for every protocol, preserving IDs and optional source zero", async () => {
  const requests = [];
  const service = createService(async (url, body) => {
    requests.push({ url, body: JSON.parse(JSON.stringify(body)) });
    return { data: { message: "IgnoreList entry added successfully" } };
  });
  for (const protocol of [1, 58, 6, 17]) {
    for (const dst_port of [0, "0", 443, "443", 65535, "*"]) {
      const input = { ...payload, dst_port, protocol, src_port: 0 };
      await service.addToWhitelist(input);
      assert.deepEqual(requests.at(-1), {
        url: "/ignorelist",
        body: { ...input, dst_port: dst_port === "*" ? "*" : Number(dst_port) },
      });
    }
  }
  await service.addToWhitelist(payload);
  assert.equal("src_port" in requests.at(-1).body, false);
});

test("invalid destination and included source ports never send requests", async () => {
  let requests = 0;
  const service = createService(async () => { requests++; });
  for (const dst_port of invalidPorts) {
    await assert.rejects(service.addToWhitelist({ ...payload, dst_port }), /must be an integer/);
  }
  for (const src_port of invalidPorts.filter(value => value !== undefined)) {
    await assert.rejects(service.addToWhitelist({ ...payload, src_port }), /must be an integer/);
  }
  assert.equal(requests, 0);
});

test("surfaces the backend error and leaves caller input unchanged", async () => {
  const service = createService(async () => {
    throw {
      isAxiosError: true,
      response: { status: 400, data: { error: "Destination port is invalid" } },
    };
  });
  const input = { ...payload, dst_port: "0" };
  await assert.rejects(service.addToWhitelist(input), /Destination port is invalid/);
  assert.equal(input.dst_port, "0");
});
