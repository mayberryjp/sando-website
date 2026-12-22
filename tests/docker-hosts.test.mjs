import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { compileScript, parse } from "@vue/compiler-sfc";
import * as vue from "vue";
import ts from "typescript";

const readSource = (path) =>
  readFileSync(new URL(path, import.meta.url), "utf8");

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
    console: { error() {} },
    setTimeout() {},
  });
  return exports;
};

const { descriptor } = parse(
  readSource("../src/components/host-details/EditHostDetail.vue")
);
const script = compileScript(descriptor, { id: "docker-hosts-test" });
const container = {
  ip_address: "192.168.1.50",
  icon: "DOCKER_CONTAINER",
  local_description: "Application container",
  docker_host: "192.168.1.10",
  management_link: "https://container.example",
  mac_address: "02:00:00:00:00:50",
};

const createEditor = (
  hostDetail = container,
  getDockerHosts = async () => ({ data: [] }),
  services = {}
) => {
  const requests = [];
  const errors = [];
  const events = [];
  const component = loadModule(script.content, {
    vue: { ...vue, onMounted() {} },
    axios: {},
    "@/services/hosts": {
      getDockerHosts,
      getUpstreamDevices: async () => ({ data: [] }),
      async updateHost(identifier, body) {
        requests.push({ identifier, body });
      },
      ...services,
    },
    "@/services/settings": {},
    "@/utils/general": { createUrlValidationRule: () => () => true },
    "@/stores/notification": {
      useNotificationStore: () => ({
        showError: (message) => errors.push(message),
        showSuccess() {},
      }),
    },
  }).default;
  const scope = vue.effectScope();
  const state = scope.run(() => component.setup(
    { hostDetail },
    { expose() {}, emit: (event) => events.push(event) }
  ));
  return { state, requests, errors, events, stop: () => scope.stop() };
};

test("loads Docker hosts lazily and excludes the device being edited", async () => {
  let calls = 0;
  const editor = createEditor({ ...container, icon: "LINUX_SERVER" }, async () => {
    calls++;
    return { data: [
      { ip_address: container.ip_address, local_description: "Self" },
      { ip_address: "192.168.1.10", local_description: "Linux server" },
      { ip_address: "192.168.1.20", local_description: "" },
    ] };
  });
  try {
    assert.equal(calls, 0);
    assert.equal(editor.state.isDockerContainer.value, false);
    editor.state.formData.value.category = "DOCKER_CONTAINER";
    await vue.nextTick();
    await new Promise(setImmediate);
    assert.equal(calls, 1);
    assert.deepEqual(
      Array.from(editor.state.dockerHostOptions.value, host => [host.ip_address, host.title]),
      [["192.168.1.20", "192.168.1.20"], ["192.168.1.10", "Linux server"]]
    );
    editor.state.formData.value.ipAddress = "192.168.1.10";
    assert.equal(editor.state.dockerHostOptions.value.length, 1);
  } finally {
    editor.stop();
  }
});

test("restores assignments and saves host-only changes with existing required fields", async () => {
  const editor = createEditor();
  try {
    await vue.nextTick();
    assert.equal(editor.state.formData.value.dockerHost, "192.168.1.10");
    assert.equal(editor.state.hasChanges.value, false);
    editor.state.formData.value.dockerHost = "192.168.1.20";
    assert.equal(editor.state.hasChanges.value, true);
    editor.state.valid.value = true;
    await editor.state.saveHost();
    const request = editor.requests[0];
    assert.equal(request.identifier, container.ip_address);
    assert.equal(request.body.docker_host, "192.168.1.20");
    for (const field of ["local_description", "management_link", "mac_address"]) {
      assert.equal(request.body[field], container[field]);
    }
    assert.equal(editor.state.hasChanges.value, false);
    assert.deepEqual(editor.events, ["saved"]);
  } finally {
    editor.stop();
  }
});

test("allows clearing the host and saving a new container without an assignment", async () => {
  for (const host of [container, { ...container, icon: "OTHER", docker_host: undefined }]) {
    const editor = createEditor(host);
    try {
      editor.state.formData.value.category = "DOCKER_CONTAINER";
      editor.state.formData.value.dockerHost = null;
      editor.state.valid.value = true;
      await editor.state.saveHost();
      assert.equal(editor.requests[0].body.docker_host, null);
    } finally {
      editor.stop();
    }
  }
});

test("hides the selector and omits docker_host for non-container saves", async () => {
  const editor = createEditor();
  try {
    editor.state.formData.value.category = "OTHER";
    editor.state.valid.value = true;
    assert.equal(editor.state.isDockerContainer.value, false);
    await editor.state.saveHost();
    assert.equal(editor.requests[0].body.icon, "OTHER");
    assert.equal("docker_host" in editor.requests[0].body, false);
  } finally {
    editor.stop();
  }
});

test("surfaces lookup failures, preserves saved assignments, and supports retry and empty results", async () => {
  let attempts = 0;
  const editor = createEditor(container, async () => {
    if (++attempts === 1) throw new Error("Server unavailable");
    return { data: [] };
  });
  try {
    await vue.nextTick();
    await new Promise(setImmediate);
    assert.equal(editor.state.dockerHostsError.value, true);
    assert.equal(editor.errors.length, 1);
    assert.equal(editor.state.formData.value.dockerHost, container.docker_host);
    await editor.state.loadDockerHosts();
    assert.equal(editor.state.dockerHostsError.value, false);
    assert.equal(editor.state.dockerHostsLoading.value, false);
    assert.equal(editor.state.dockerHostOptions.value.length, 0);
  } finally {
    editor.stop();
  }
});

test("requests eligible servers from the dedicated endpoint and propagates errors", async () => {
  const requests = [];
  const failure = new Error("Backend failed");
  let fail = false;
  const service = loadModule(readSource("../src/services/hosts.ts"), {
    "./api": { default: {
      async get(path) {
        requests.push(path);
        if (fail) throw failure;
        return { data: [] };
      },
    } },
  });
  await service.getDockerHosts();
  assert.equal(requests[0], "localhosts/docker-hosts");
  fail = true;
  await assert.rejects(service.getDockerHosts(), error => error === failure);
});

test("loads upstream options with IP or MAC identifiers and excludes the device being edited", async () => {
  const editor = createEditor(container, undefined, {
    getUpstreamDevices: async () => ({ data: [
      { ...container, icon: "NETWORK_SWITCH" },
      { ip_address: null, mac_address: container.mac_address.toUpperCase(), local_description: "Self by MAC", icon: "ROUTER" },
      { ip_address: "192.168.1.1", mac_address: "00:00:00:00:00:01", local_description: "Firewall", icon: "FIREWALL" },
      { ip_address: null, mac_address: "00:00:00:00:00:02", local_description: "Switch", icon: "NETWORK_SWITCH" },
      { ip_address: "192.168.1.3", mac_address: null, local_description: null, icon: "WIFI_ACCESS_POINT" },
    ] }),
  });
  try {
    await editor.state.loadUpstreamDevices();
    assert.deepEqual(
      Array.from(editor.state.upstreamDeviceOptions.value, item => [item.identifier, item.title]),
      [
        ["192.168.1.3", "192.168.1.3"],
        ["192.168.1.1", "Firewall (192.168.1.1)"],
        ["00:00:00:00:00:02", "Switch (00:00:00:00:00:02)"],
      ]
    );
    editor.state.formData.value.ipAddress = "192.168.1.1";
    assert.equal(editor.state.upstreamDeviceOptions.value.length, 2);
  } finally {
    editor.stop();
  }
});

test("restores upstream selections without sharing arrays and saves replacements and clearing", async () => {
  const host = { ...container, upstream_devices: ["192.168.1.1"] };
  const editor = createEditor(host);
  try {
    assert.deepEqual(Array.from(editor.state.formData.value.upstreamDevices), host.upstream_devices);
    assert.equal(editor.state.hasChanges.value, false);
    editor.state.formData.value.upstreamDevices.push("00:00:00:00:00:02");
    assert.deepEqual(host.upstream_devices, ["192.168.1.1"]);
    assert.deepEqual(Array.from(editor.state.originalData.value.upstreamDevices), ["192.168.1.1"]);
    assert.equal(editor.state.hasChanges.value, true);
    editor.state.valid.value = true;
    await editor.state.saveHost();
    assert.deepEqual(Array.from(editor.requests[0].body.upstream_devices), ["192.168.1.1", "00:00:00:00:00:02"]);
    assert.equal(editor.state.hasChanges.value, false);

    editor.state.formData.value.upstreamDevices.splice(0);
    assert.equal(editor.state.hasChanges.value, true);
    await editor.state.saveHost();
    assert.deepEqual(Array.from(editor.requests[1].body.upstream_devices), []);
    assert.equal(editor.state.hasChanges.value, false);
  } finally {
    editor.stop();
  }
});

test("ignores selection order and omits unchanged upstream assignments from unrelated saves", async () => {
  for (const upstream_devices of [undefined, ["192.168.1.1", "00:00:00:00:00:02"]]) {
    const editor = createEditor({ ...container, upstream_devices });
    try {
      editor.state.formData.value.upstreamDevices.reverse();
      assert.equal(editor.state.hasChanges.value, false);
      editor.state.formData.value.friendlyName = "Updated name";
      editor.state.valid.value = true;
      await editor.state.saveHost();
      assert.equal("upstream_devices" in editor.requests[0].body, false);
    } finally {
      editor.stop();
    }
  }
});

test("preserves upstream selections on lookup failure and supports retry with empty results", async () => {
  let attempts = 0;
  const editor = createEditor({ ...container, upstream_devices: ["192.168.1.1"] }, undefined, {
    getUpstreamDevices: async () => {
      if (++attempts === 1) throw new Error("Server unavailable");
      return { data: [] };
    },
  });
  try {
    await editor.state.loadUpstreamDevices();
    assert.equal(editor.state.upstreamDevicesError.value, true);
    assert.equal(editor.state.upstreamDevicesLoading.value, false);
    assert.match(editor.errors[0], /Failed to load upstream devices/);
    assert.deepEqual(Array.from(editor.state.formData.value.upstreamDevices), ["192.168.1.1"]);
    editor.state.formData.value.friendlyName = "Updated while lookup unavailable";
    editor.state.valid.value = true;
    await editor.state.saveHost();
    assert.equal("upstream_devices" in editor.requests[0].body, false);
    await editor.state.loadUpstreamDevices();
    assert.equal(editor.state.upstreamDevicesError.value, false);
    assert.equal(editor.state.upstreamDeviceOptions.value.length, 0);
  } finally {
    editor.stop();
  }
});

test("saves upstream assignments using the MAC identifier for a host without an IP", async () => {
  const editor = createEditor({ ...container, ip_address: null });
  try {
    editor.state.formData.value.upstreamDevices = ["192.168.1.1"];
    editor.state.valid.value = true;
    await editor.state.saveHost();
    assert.equal(editor.requests[0].identifier, container.mac_address);
    assert.deepEqual(Array.from(editor.requests[0].body.upstream_devices), ["192.168.1.1"]);
  } finally {
    editor.stop();
  }
});

test("reports rejected upstream updates without marking the selection as saved", async () => {
  const editor = createEditor(container, undefined, {
    updateHost: async () => { throw new Error("Invalid upstream reference"); },
  });
  try {
    editor.state.formData.value.upstreamDevices = ["192.168.1.1"];
    editor.state.valid.value = true;
    await editor.state.saveHost();
    assert.equal(editor.errors.length, 1);
    assert.equal(editor.events.length, 0);
    assert.equal(editor.state.hasChanges.value, true);
    assert.equal(editor.state.saving.value, false);
  } finally {
    editor.stop();
  }
});

test("requests eligible upstream devices and sends replacements through the host update endpoint", async () => {
  const requests = [];
  const failure = new Error("Backend failed");
  let fail = false;
  const service = loadModule(readSource("../src/services/hosts.ts"), {
    "./api": { default: {
      async get(path) {
        requests.push(path);
        if (fail) throw failure;
        return { data: [] };
      },
      async put(path, body) {
        requests.push({ path, body });
        return { data: {} };
      },
    } },
  });
  await service.getUpstreamDevices();
  assert.equal(requests[0], "localhosts/upstream-devices");
  await service.updateHost(container.mac_address, { upstream_devices: [] });
  assert.deepEqual(requests[1], {
    path: `localhosts/${container.mac_address}`,
    body: { upstream_devices: [] },
  });
  fail = true;
  await assert.rejects(service.getUpstreamDevices(), error => error === failure);
});
