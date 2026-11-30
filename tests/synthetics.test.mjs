import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { runInNewContext } from "node:vm";
import { compileScript, parse } from "@vue/compiler-sfc";
import * as vue from "vue";
import ts from "typescript";

const readSource = path => readFileSync(new URL(path, import.meta.url), "utf8");
const loadModule = (source, imports, globals = {}) => {
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  });
  const exports = {};
  runInNewContext(outputText, {
    exports, Intl, Date, console: { error() {} }, ...globals,
    require: name => {
      assert.ok(name in imports, `Unexpected import: ${name}`);
      return imports[name];
    },
  });
  return exports;
};
const firstHour = 1795993200;
const hourUtils = loadModule(readSource("../src/utils/senderstats.ts"), {});
const stats = ["netflow", "ipfix"].flatMap(protocol => Array.from({ length: 100 }, (_, index) => ({
  protocol, hour: firstHour + index * 3600,
  sent: index === 0 ? 0 : 600,
  processed: index === 0 ? 0 : 597,
  loss: index === 0 ? 0 : 3,
  loss_pct: index === 0 ? null : 0.5,
  min_latency_ms: index === 0 ? null : 1250.5,
  avg_latency_ms: index === 0 ? null : 60420.8,
  max_latency_ms: index === 0 ? null : 119850.2,
}))).reverse();

function setup(getSynthetics, globals = {}) {
  const errors = [];
  const timer = { callback: undefined, interval: undefined, cleared: false };
  let mounted, unmounted;
  const { descriptor } = parse(readSource("../src/components/settings/Synthetics.vue"));
  const script = compileScript(descriptor, { id: "synthetics-test" });
  const component = loadModule(script.content, {
    vue: {
      ...vue,
      onMounted(fn) { mounted = fn; },
      onBeforeUnmount(fn) { unmounted = fn; },
    },
    "@/services/synthetics": { getSynthetics },
    "@/utils/senderstats": hourUtils,
    "@/stores/notification": { useNotificationStore: () => ({
      showError: message => errors.push(message),
    }) },
  }, {
    setInterval(callback, interval) {
      timer.callback = callback;
      timer.interval = interval;
      return timer;
    },
    clearInterval(handle) {
      if (handle === timer) timer.cleared = true;
    },
    ...globals,
  }).default;
  return {
    state: component.setup({}, { expose() {} }),
    errors,
    timer,
    mount: () => mounted(),
    unmount: () => unmounted(),
  };
}

test("synthetics service fetches the complete response without pagination and propagates failures", async () => {
  const requests = [];
  const failure = new Error("Collector unavailable");
  let fail = false;
  const result = { stats };
  const service = loadModule(readSource("../src/services/synthetics.ts"), {
    "./api": { default: { async get(...args) {
      requests.push(args);
      if (fail) throw failure;
      return { data: result };
    } } },
  });
  assert.deepEqual(JSON.parse(JSON.stringify(await service.getSynthetics())), result);
  assert.deepEqual(requests[0], ["/synthetics"]);
  fail = true;
  await assert.rejects(service.getSynthetics(), error => error === failure);
});

test("synthetics refreshes every minute without overlapping requests and stops on unmount", async () => {
  const pending = [];
  const app = setup(() => new Promise(resolve => pending.push(resolve)));
  const initial = app.mount();
  assert.equal(app.timer.interval, 60_000);
  assert.equal(pending.length, 1);
  app.timer.callback();
  assert.equal(pending.length, 1);
  pending[0]({ stats: [stats[0]] });
  await initial;

  app.timer.callback();
  assert.equal(pending.length, 2);
  app.timer.callback();
  assert.equal(pending.length, 2);
  pending[1]({ stats: [stats[1]] });
  await setImmediate();
  assert.equal(app.state.tableRows.value[0].id, `${stats[1].protocol}-${stats[1].hour}`);

  app.timer.callback();
  assert.equal(pending.length, 3);
  app.unmount();
  assert.equal(app.timer.cleared, true);
  pending[2]({ stats: [] });
  await setImmediate();
  assert.equal(app.state.tableRows.value.length, 1);
});

test("current-hour marker follows the clock across refreshes, not the newest reported hour", async () => {
  let now = firstHour * 1000 + 30 * 60_000;
  class ClockDate extends Date {
    static now() { return now; }
  }
  const row = { ...stats[0], hour: firstHour };
  const app = setup(async () => ({ stats: [row] }), { Date: ClockDate });
  await app.mount();
  assert.equal(app.state.currentHour.value, row.hour);
  now += 3_600_000;
  await app.state.loadStats();
  assert.equal(app.state.currentHour.value, row.hour + 3600);
  assert.notEqual(app.state.tableRows.value[0].hour, app.state.currentHour.value);
  app.unmount();
});

test("synthetics accepts epoch seconds, local SQL timestamps, and timezone-qualified timestamps", async () => {
  const input = [
    { ...stats[0], hour: firstHour },
    { ...stats[0], hour: "2026-11-30 08:00:00" },
    { ...stats[0], hour: "2026-11-30T08:00:00+09:00" },
  ];
  const service = loadModule(readSource("../src/services/synthetics.ts"), {
    "./api": { default: { async get() { return { data: { stats: input } }; } } },
  });
  const response = await service.getSynthetics();
  assert.deepEqual(Array.from(response.stats, stat => stat.hour), [
    firstHour,
    new Date(2026, 10, 30, 8).getTime() / 1000,
    Date.parse("2026-11-30T08:00:00+09:00") / 1000,
  ]);
  assert.equal(input[1].hour, "2026-11-30 08:00:00");
  const app = setup(service.getSynthetics);
  await app.mount();
  for (const stat of app.state.tableRows.value) {
    assert.doesNotThrow(() => app.state.formatHour(stat.hour));
  }
  assert.ok(app.state.series.value.every(series => series.data.every(point => Number.isFinite(point.x))));
  app.unmount();
});

test("invalid synthetic hours fail during loading, notify, and never reach the renderer", async () => {
  const input = { ...stats[0], hour: "invalid timestamp" };
  const service = loadModule(readSource("../src/services/synthetics.ts"), {
    "./api": { default: { async get() { return { data: { stats: [input] } }; } } },
  });
  await assert.rejects(service.getSynthetics(), /Invalid synthetic hour/);
  const app = setup(service.getSynthetics);
  await app.mount();
  assert.equal(app.state.tableRows.value.length, 0);
  assert.equal(app.state.series.value.length, 0);
  assert.equal(app.errors.length, 1);
  assert.equal(app.state.loading.value, false);
  app.unmount();
});

test("charts retain all 200 results while the newest-first table excludes empty hours", async () => {
  const app = setup(async () => ({ stats }));
  await app.mount();
  const { state } = app;
  assert.equal(state.tableRows.value.length, 198);
  assert.equal(new Set(state.tableRows.value.map(row => row.id)).size, 198);
  assert.equal(state.tableRows.value[0].hour, firstHour + 99 * 3600);
  assert.equal(state.tableRows.value[197].hour, firstHour + 3600);
  assert.equal(state.series.value.length, 4);
  for (const series of state.series.value) {
    assert.equal(series.data.length, 100);
    assert.equal(series.data[0].x, firstHour * 1000);
    assert.equal(series.data[99].x - series.data[0].x, 99 * 3_600_000);
    assert.equal(series.data[0].y, null);
    assert.equal(series.data[1].y, series.metric === "loss" ? 0.5 : 60.4208);
  }
  const axes = state.chartOptions.value.yaxis;
  assert.deepEqual(Array.from(axes[0].seriesName), ["NetFlow loss", "IPFIX loss"]);
  assert.deepEqual(Array.from(axes[1].seriesName), ["NetFlow avg latency", "IPFIX avg latency"]);
  assert.equal(axes[1].opposite, true);
  assert.equal(axes[0].labels.formatter(0.5), "0.5%");
  assert.equal(axes[1].labels.formatter(60.4208), "60s");
  for (const [index, group] of state.series.value.entries()) {
    const tooltip = state.chartOptions.value.tooltip.y[index];
    assert.equal(tooltip.formatter(group.data[1].y), group.metric === "loss" ? "0.5%" : "60s");
    assert.equal(tooltip.formatter(null), "-");
  }
  assert.equal(state.tableRows.value[0].loss, 3);
  assert.equal(state.tableRows.value[0].avg_latency_ms, 60420.8);
  const formatter = new Intl.DateTimeFormat(undefined, {
    year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
  });
  assert.equal(state.formatHour(firstHour), formatter.format(new Date(firstHour * 1000)));
  assert.equal(state.formatPercent(null), "-");
  assert.equal(state.formatLatency(null), "-");
  assert.equal(state.formatPercent(0), "0%");
  assert.equal(state.formatLatency(0), "0s");
  assert.equal(state.formatLatency(1250.5), "1s");
  assert.equal(state.formatLatency(60420.8), "60s");
  assert.equal(state.formatLatency(119850.2), "120s");
  assert.equal(state.formatLatency(75500), "76s");
  const axis = state.chartOptions.value.xaxis;
  assert.equal(axis.max - axis.min, 100 * 3_600_000);
  assert.equal((axis.max - axis.min) / axis.tickAmount, 2 * 3_600_000);
  assert.equal(axis.max, (firstHour + 100 * 3600) * 1000);
  const axisFormatter = new Intl.DateTimeFormat(undefined, {
    month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
  });
  assert.equal(axis.labels.formatter(String(axis.min)), axisFormatter.format(new Date(axis.min)));
  app.unmount();
});

test("dual axes still map correctly with only one protocol, preserving real zeros and null latency", async () => {
  const row = { ...stats[0], protocol: "ipfix", loss_pct: 0, avg_latency_ms: 0 };
  const pending = { ...row, hour: row.hour + 3600, loss_pct: 100, avg_latency_ms: null };
  const app = setup(async () => ({ stats: [pending, row] }));
  await app.mount();
  const { state } = app;
  assert.equal(state.series.value.length, 2);
  assert.deepEqual(Array.from(state.series.value[0].data, point => point.y), [0, 100]);
  assert.deepEqual(Array.from(state.series.value[1].data, point => point.y), [0, null]);
  assert.deepEqual(Array.from(state.chartOptions.value.yaxis[0].seriesName), ["IPFIX loss"]);
  assert.deepEqual(Array.from(state.chartOptions.value.yaxis[1].seriesName), ["IPFIX avg latency"]);
  assert.equal(state.chartOptions.value.tooltip.y[1].formatter(0), "0s");
  app.unmount();
});

test("table keeps zero-loss, pending and processed-only results but hides no-probe hours", async () => {
  const empty = { ...stats[0], sent: 0, processed: 0, loss: 0, loss_pct: null,
    min_latency_ms: null, avg_latency_ms: null, max_latency_ms: null };
  const successful = { ...empty, hour: empty.hour + 3600,
    sent: 600, processed: 600, loss_pct: 0 };
  const pending = { ...empty, hour: empty.hour + 7200,
    sent: 1, loss: 1, loss_pct: 100 };
  const processedOnly = { ...empty, hour: empty.hour + 10800, processed: 1, loss: -1 };
  let results = [empty, successful, pending, processedOnly];
  const app = setup(async () => ({ stats: results }));
  await app.mount();
  assert.deepEqual(Array.from(app.state.tableRows.value, row => row.hour),
    [processedOnly.hour, pending.hour, successful.hour]);
  assert.equal(app.state.tableRows.value[2].loss_pct, 0);
  assert.equal(app.state.tableRows.value[1].avg_latency_ms, null);

  results = [empty];
  await app.state.loadStats();
  assert.equal(app.state.tableRows.value.length, 0);
  assert.equal(app.state.series.value[0].data[0].y, null);
  assert.equal(app.state.chartOptions.value.xaxis.max - app.state.chartOptions.value.xaxis.min,
    100 * 3_600_000);
  app.unmount();
});

test("failed refreshes preserve results and notify; retry, empty response, and unmount are handled", async () => {
  const pending = [];
  const app = setup(() => new Promise((resolve, reject) => pending.push({ resolve, reject })));
  const { state } = app;
  const older = state.loadStats();
  const newer = state.loadStats();
  pending[1].resolve({ stats });
  await newer;
  pending[0].resolve({ stats: [] });
  await older;
  assert.equal(state.tableRows.value.length, 198);

  const failed = state.loadStats();
  pending[2].reject(new Error("Unavailable"));
  await failed;
  assert.equal(state.tableRows.value.length, 198);
  assert.match(state.errorMessage.value, /Unable to load/);
  assert.equal(app.errors.length, 1);
  assert.equal(state.loading.value, false);

  const retry = state.loadStats();
  pending[3].resolve({ stats: [] });
  await retry;
  assert.equal(state.errorMessage.value, "");
  assert.equal(state.tableRows.value.length, 0);
  assert.equal(state.series.value.length, 0);

  const afterUnmount = state.loadStats();
  app.unmount();
  pending[4].reject(new Error("Unmounted"));
  await afterUnmount;
  assert.equal(app.errors.length, 1);
});
