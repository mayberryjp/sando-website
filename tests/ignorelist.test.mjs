import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { isAxiosError } from "axios";
import { compileScript, parse } from "@vue/compiler-sfc";
import * as vue from "vue";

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
    },
    {
      ignorelist_id: "example-unseen-rule", src_ip: "10.0.20.0", dst_ip: "8.8.8.8",
      dst_port: 53, protocol: 17, added: "2026-11-29 09:00:00", enabled: 1,
      last_seen: null, reason: "no_flow_history",
    },
    {
      ignorelist_id: "example-unknown-date-rule", src_ip: "*", dst_ip: "10.0.20.10",
      dst_port: "*", protocol: 6, added: null, enabled: 0,
      last_seen: null, reason: "unknown_last_seen",
    },
  ];

  const loadComponent = (path, imports) => {
    const { descriptor } = parse(readFileSync(new URL(path, import.meta.url), "utf8"));
    const script = compileScript(descriptor, { id: "ignorelist-test" });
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
    const component = loadComponent("../src/components/host-details/IgnoreList.vue", {
      vue,
      "@/services/hosts": { async deleteIgnoreListItem(id) {
        requests.push(id);
        if (fail) throw new Error("Unavailable");
      } },
      "@/utils/date": {
        formatMixedTimestamp: value => value,
        formatDate: value => value ?? "-",
        formatDateWithDaysAgo: value => value ?? "-",
      },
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
    assert.ok(keys().includes("first_seen"));
    assert.ok(keys().includes("times_seen"));
    assert.ok(!keys().includes("added"));
    props.showCleanupColumns = true;
    assert.ok(keys().includes("added"));
    assert.ok(keys().includes("reason"));
    assert.ok(!keys().includes("enabled"));
    assert.ok(!keys().includes("times_seen"));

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
const dates = loadModule("../src/utils/date.ts");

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
