import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { compileScript, parse } from "@vue/compiler-sfc";
import * as vue from "vue";
import ts from "typescript";

const readSource = path => readFileSync(new URL(path, import.meta.url), "utf8");
const now = Date.parse("2026-11-30T22:37:00Z");
const hour = 3_600_000;
const loadModule = (source, imports = {}, globals = {}) => {
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  runInNewContext(outputText, {
    exports, console, Intl, Date, ...globals,
    require: name => {
      assert.ok(name in imports, `Unexpected import: ${name}`);
      return imports[name];
    },
  });
  return exports;
};
const utils = loadModule(readSource("../src/utils/senderstats.ts"));
const stat = (timestamp, collector = "ipfix", counts = {}) => ({
  sender_ip: "10.0.0.1", collector, timestamp,
  packet_count: 5, flow_count: 0, error_count: 2, ...counts,
});
const sparse = [
  stat("2026-11-30T22:00:00Z"),
  stat("2026-11-30T20:00:00Z", "netflow", { packet_count: 3, flow_count: 40 }),
  stat("2026-11-26T19:00:00Z", "ipfix", { packet_count: 1 }),
];

function setup(getSenderStats) {
  const errors = [];
  let mounted, unmounted, interval, cleared;
  const scope = vue.effectScope();
  const { descriptor } = parse(readSource("../src/components/settings/SenderStats.vue"));
  const script = compileScript(descriptor, { id: "sender-stats-test" });
  class Clock extends Date {
    static now() { return now; }
  }
  const component = loadModule(script.content, {
    vue: {
      ...vue,
      onMounted(fn) { mounted = fn; },
      onBeforeUnmount(fn) { unmounted = fn; },
    },
    axios: { default: { isAxiosError: error => error.isAxiosError === true } },
    "@/services/senderstats": { getSenderStats },
    "@/utils/senderstats": utils,
    "@/stores/notification": { useNotificationStore: () => ({
      showError: message => errors.push(message),
    }) },
  }, {
    Date: Clock,
    setInterval(fn, delay) { interval = { fn, delay }; return 42; },
    clearInterval(id) { cleared = id; },
  }).default;
  return {
    state: scope.run(() => component.setup({}, { expose() {} })),
    errors,
    mount() { mounted(); },
    get interval() { return interval; },
    get cleared() { return cleared; },
    unmount() { scope.stop(); unmounted(); },
  };
}

test("sparse history preserves only reported rows within the 100-hour window", async () => {
  const hours = utils.senderHourWindow(now);
  assert.equal(hours.length, 100);
  assert.equal(hours[99], Date.parse("2026-11-30T22:00:00Z"));
  assert.equal(hours[0], hours[99] - 99 * hour);
  const app = setup(async () => ({ stats: [
    ...sparse,
    stat("2026-11-26T18:00:00Z", "netflow"),
    stat("2026-11-30T23:00:00Z", "ipfix"),
    { ...stat("2026-11-30T21:00:00Z"), sender_ip: "2001:db8::1" },
    { ...stat("2026-11-26T18:00:00Z"), sender_ip: "stale-only" },
  ] }));
  await app.state.loadStats();
  const rows = app.state.tableRows.value;
  assert.equal(rows.length, 4);
  assert.equal(new Set(rows.map(row => row.id)).size, 4);
  const current = rows.find(row => row.collector === "ipfix" && row.sender_ip === "10.0.0.1"
    && Date.parse(row.timestamp) === hours[99]);
  assert.equal(current.packet_count, 5);
  assert.equal(current.flow_count, 0);
  assert.equal(current.error_count, 2);
  const gap = rows.find(row => row.collector === "ipfix" && row.sender_ip === "10.0.0.1"
    && Date.parse(row.timestamp) === hours[98]);
  assert.equal(gap, undefined);
  assert.equal(rows.some(row => row.sender_ip === "stale-only"), false);
  app.unmount();
});

test("chart shows all senders' reported packet counts across a fixed 100-hour window", async () => {
  let response = sparse;
  const app = setup(async () => ({ stats: response }));
  const { state } = app;
  await state.loadStats();
  assert.equal(state.tableRows.value.length, 3);
  assert.equal(Date.parse(state.tableRows.value[0].timestamp), Date.parse(state.currentTimestamp.value));
  assert.equal(state.series.value.length, 2);
  assert.equal(state.series.value.reduce((count, series) => count + series.data.length, 0), 3);
  const ipfix = state.series.value.find(series => series.name.includes("IPFIX"));
  assert.equal(ipfix.data.length, 2);
  assert.equal(ipfix.data[1].x - ipfix.data[0].x, 99 * hour);
  assert.equal(state.chartOptions.value.xaxis.max - state.chartOptions.value.xaxis.min, 100 * hour);
  assert.equal(
    (state.chartOptions.value.xaxis.max - state.chartOptions.value.xaxis.min) /
      state.chartOptions.value.xaxis.tickAmount,
    2 * hour
  );
  const netflow = state.series.value.find(series => series.name.includes("NetFlow v5"));
  assert.match(netflow.name, /10\.0\.0\.1.*NetFlow v5/);
  assert.equal(netflow.data.length, 1);
  assert.equal(netflow.data[0].y, 3);
  assert.equal(ipfix.data[1].y, 5);
  assert.equal(state.tableRows.value.find(row => row.collector === "netflow").flow_count, 40);
  assert.equal(state.chartOptions.value.xaxis.max - state.chartOptions.value.xaxis.min, 100 * hour);
  const axisFormatter = new Intl.DateTimeFormat(undefined, {
    month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
  });
  for (const timestamp of [state.chartOptions.value.xaxis.min, state.chartOptions.value.xaxis.max]) {
    assert.equal(state.chartOptions.value.xaxis.labels.formatter(String(timestamp)),
      axisFormatter.format(new Date(timestamp)));
  }
  const localFormatter = new Intl.DateTimeFormat(undefined, {
    year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
  });
  assert.equal(state.formatTimestamp(sparse[0].timestamp), localFormatter.format(new Date(sparse[0].timestamp)));
  response = [];
  await state.loadStats();
  assert.equal(state.series.value.length, 0);
  assert.equal(state.tableRows.value.length, 0);
  assert.equal(state.chartOptions.value.xaxis.max - state.chartOptions.value.xaxis.min, 100 * hour);
  app.unmount();
});

test("API errors are visible rather than padded empty history; retry and latest request win", async () => {
  const pending = [];
  const app = setup(() => new Promise((resolve, reject) => pending.push({ resolve, reject })));
  const { state } = app;
  const old = state.loadStats();
  const latest = state.loadStats();
  pending[1].resolve({ stats: sparse });
  await latest;
  pending[0].resolve({ stats: [] });
  await old;
  assert.equal(state.tableRows.value.length, 3);
  for (const [status, error] of [[400, "Invalid collector"], [500, "Database failure"]]) {
    const failed = state.loadStats();
    pending.at(-1).reject({ isAxiosError: true, response: { status, data: { error } } });
    await failed;
    assert.ok(state.errorMessage.value.includes(error));
    assert.equal(state.tableRows.value.length, 0);
    assert.equal(state.series.value.length, 0);
    assert.equal(state.loading.value, false);
  }
  assert.equal(app.errors.length, 2);
  const retry = state.loadStats();
  pending.at(-1).resolve({ stats: [] });
  await retry;
  assert.equal(state.errorMessage.value, "");
  assert.equal(state.tableRows.value.length, 0);
  const abandoned = state.loadStats();
  app.unmount();
  pending.at(-1).reject(new Error("late error"));
  await abandoned;
  assert.equal(app.errors.length, 2);
});

test("refresh starts on mount, skips overlapping requests, and is cleaned up on unmount", async () => {
  let calls = 0;
  let resolve;
  const app = setup(() => {
    calls++;
    return new Promise(done => { resolve = done; });
  });
  app.mount();
  assert.equal(calls, 1);
  assert.equal(app.interval.delay, 60_000);
  app.interval.fn();
  assert.equal(calls, 1);
  resolve({ stats: sparse });
  await new Promise(done => setImmediate(done));
  app.interval.fn();
  assert.equal(calls, 2);
  app.unmount();
  assert.equal(app.cleared, 42);
  resolve({ stats: [] });
  await new Promise(done => setImmediate(done));
});

test("service requests the complete sender stats response and propagates failures", async () => {
  const failure = new Error("database failed");
  let path;
  const response = { stats: sparse };
  const service = loadModule(readSource("../src/services/senderstats.ts"), {
    "./api": { default: { async get(url) { path = url; return { data: response }; } } },
  });
  assert.equal(await service.getSenderStats(), response);
  assert.equal(path, "/senderstats");
  const broken = loadModule(readSource("../src/services/senderstats.ts"), {
    "./api": { default: { async get() { throw failure; } } },
  });
  await assert.rejects(broken.getSenderStats(), error => error === failure);
});
