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

const createEditor = (hostDetail = container, getDockerHosts = async () => ({ data: [] })) => {
  const requests = [];
  const errors = [];
  const events = [];
  const component = loadModule(script.content, {
    vue: { ...vue, onMounted() {} },
    axios: {},
    "@/services/hosts": {
      getDockerHosts,
      async updateHost(identifier, body) {
        requests.push({ identifier, body });
      },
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
