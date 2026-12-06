import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { compileScript, parse } from "@vue/compiler-sfc";
import * as vue from "vue";
import ts from "typescript";

const readSource = path => readFileSync(new URL(path, import.meta.url), "utf8");
const loadModule = (source, imports = {}) => {
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  runInNewContext(outputText, {
    exports, console,
    require: name => {
      assert.ok(name in imports, `Unexpected import: ${name}`);
      return imports[name];
    },
  });
  return exports;
};
const { descriptor } = parse(readSource("../src/components/explore/ExploreTable.vue"));
const script = compileScript(descriptor, { id: "explore-sorting-test" });
const component = loadModule(script.content, {
  vue,
  "@/utils/protocol": loadModule(readSource("../src/utils/protocol.ts")),
  "@/utils/date": loadModule(readSource("../src/utils/date.ts")),
  "@/utils/filesize": loadModule(readSource("../src/utils/filesize.ts")),
}).default;

function setup(rows) {
  const props = vue.reactive({ data: rows, loading: false, totalItems: 400 });
  const events = [];
  const state = component.setup(props, {
    expose() {},
    emit: (...args) => events.push(args),
  });
  return { props, state, events };
}

test("all columns sort the loaded page ascending and descending without mutating rows", () => {
  const high = {
    src_ip: "10.0.0.10", dst_ip: "192.168.1.10",
    src_sandoname: "Zulu", src_dns: "aaa.example",
    dst_sandoname: null, dst_dns: "", dst_isp: "Zulu ISP",
    dst_port: 100, protocol: "17", max_last_seen: "2026-12-07 10:00:00",
    sum_packets: 100, sum_bytes: 10000, sum_times_seen: 10,
  };
  const low = {
    src_ip: "10.0.0.2", dst_ip: "192.168.1.2",
    src_sandoname: " ", src_dns: "Alpha.example",
    dst_sandoname: null, dst_dns: null, dst_isp: null, dst_country: "Alpha",
    dst_port: 20, protocol: "6", max_last_seen: "2026-12-06 23:00:00",
    sum_packets: 20, sum_bytes: 20, sum_times_seen: 2,
  };
  const { state, props, events } = setup([high, low]);
  for (const header of state.headers.value) {
    state.sortBy.value = [{ key: header.key, order: "asc" }];
    assert.equal(state.sortedData.value[0], props.data[1], header.key);
    state.sortBy.value = [{ key: header.key, order: "desc" }];
    assert.equal(state.sortedData.value[0], props.data[0], header.key);
  }
  assert.equal(props.data[0].src_ip, high.src_ip);
  assert.equal(events.length, 0);
  state.sortBy.value = [];
  assert.equal(state.sortedData.value, props.data);
});

test("sorting persists across page replacements, uses displayed fallbacks, and preserves pagination events", () => {
  const { state, props, events } = setup([
    { src_sandoname: " Beta ", src_dns: "z.example" },
    { src_sandoname: null, src_dns: "", src_isp: null, src_country: null },
    { src_sandoname: null, src_dns: "Alpha" },
  ]);
  state.sortBy.value = [{ key: "src_dns", order: "asc" }];
  assert.deepEqual(Array.from(state.sortedData.value, state.getSourceDetails), ["", "Alpha", "Beta"]);
  props.data = [
    { src_sandoname: "Zulu" },
    { src_sandoname: "Charlie" },
  ];
  assert.deepEqual(Array.from(state.sortedData.value, state.getSourceDetails), ["Charlie", "Zulu"]);
  state.handleOptionsUpdate({ page: 2, itemsPerPage: 100 });
  assert.equal(events.length, 1);
  assert.equal(events[0][0], "changePage");
  assert.equal(events[0][1], 1);
  state.handleOptionsUpdate({ page: 2, itemsPerPage: 100 });
  assert.equal(events.length, 1);
  assert.equal(props.totalItems, 400);
});
