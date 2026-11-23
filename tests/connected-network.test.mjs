import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { compileTemplate, parse } from "@vue/compiler-sfc";
import * as vue from "vue";
import { renderToString } from "vue/server-renderer";
import ts from "typescript";

const source = readFileSync(
  new URL("../src/views/HostDetailsView.vue", import.meta.url), "utf8"
);
const { descriptor } = parse(source);
const fields = [];
const collectFields = (node) => {
  if (node.tag === "div" && node.children.some(child =>
    child.type === 2 && /(?:Upstream Interface|Connected (?:Interface|Network)):/.test(child.content)
  )) {
    fields.push(node.loc.source);
  }
  for (const child of node.children ?? []) collectFields(child);
};
collectFields(descriptor.template.ast);
assert.equal(fields.length, 1);

const compiled = compileTemplate({
  source: fields.join("\n"),
  filename: "HostDetailsView.vue",
  id: "connected-network-test",
});
assert.deepEqual(compiled.errors, []);
const { outputText } = ts.transpileModule(compiled.code, {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
});
const exports = {};
runInNewContext(outputText, {
  exports,
  require: (name) => {
    assert.equal(name, "vue");
    return vue;
  },
});
const renderFields = (host) => renderToString(vue.createSSRApp({
  render: exports.render,
  data: () => ({ localHostDetail: host }),
}));

test("uppercases the interface name without changing backend data and omits the network", async () => {
  for (const network of ["10.1.10.2/24", "fd00:1234::/64"]) {
    const host = {
      connected_interface_name: "server_vlan",
      connected_network: network,
    };
    const html = await renderFields(host);
    assert.ok(html.includes("Upstream Interface: SERVER_VLAN"));
    assert.ok(!html.includes("Connected Interface:"));
    assert.ok(!html.includes("Connected Network:"));
    assert.ok(!html.includes(network));
    assert.equal(host.connected_interface_name, "server_vlan");
  }
});

test("hides missing, null, or empty upstream interface names", async () => {
  for (const value of [undefined, null, ""]) {
    const html = await renderFields({
      connected_interface_name: value,
      connected_network: value,
    });
    assert.ok(!html.includes("Upstream Interface:"));
    assert.ok(!html.includes("Connected Network:"));
  }
});

test("does not display a network when the interface is absent", async () => {
  const networkOnly = await renderFields({
    connected_interface_name: null,
    connected_network: "192.168.1.0/24",
  });
  assert.ok(!networkOnly.includes("Connected Network:"));
  assert.ok(!networkOnly.includes("Upstream Interface:"));

  const interfaceOnly = await renderFields({
    connected_interface_name: "lan",
    connected_network: null,
  });
  assert.ok(interfaceOnly.includes("Upstream Interface: LAN"));
  assert.ok(!interfaceOnly.includes("Connected Network:"));
});
