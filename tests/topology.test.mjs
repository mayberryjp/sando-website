import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { compileScript, parse } from "@vue/compiler-sfc";
import * as vue from "vue";
import { renderToString } from "vue/server-renderer";
import ts from "typescript";

const source = readFileSync(new URL("../src/utils/topology.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 },
});
const { buildTopology } = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`);
const network = { cidr: "10.0.0.0/24", firewall_interface_name: "LAN", router: "10.0.0.1" };
const host = (id, fields = {}) => ({
  ip_address: id, mac_address: null, local_description: id, icon: "DESKTOP_COMPUTER",
  connected_network: network.cidr, ...fields,
});
const overlaps = (a, b) =>
  a.x < b.x + b.width && a.x + a.width > b.x &&
  a.y < b.y + b.height && a.y + a.height > b.y;

test("builds only recorded upstream links, resolving IP and MAC references and multiple parents", async () => {
  const graph = await buildTopology([
    host("10.0.0.1", { icon: "FIREWALL" }),
    host(null, { mac_address: "AA:BB:CC:DD:EE:FF", local_description: "Switch", icon: "NETWORK_SWITCH" }),
    host("10.0.0.2", { upstream_devices: ["10.0.0.1", "aa:bb:cc:dd:ee:ff", "10.0.0.1"] }),
    host("10.0.0.3"),
  ], [network]);
  assert.equal(graph.edges.length, 2);
  assert.deepEqual(Array.from(graph.edges, edge => edge.source).sort(), ["10.0.0.1", "AA:BB:CC:DD:EE:FF"]);
  assert.ok(graph.edges.every(edge => edge.target === "10.0.0.2"));
  const child = graph.nodes.find(node => node.id === "10.0.0.2");
  assert.ok(graph.nodes.filter(node => node.id !== child.id && node.id !== "10.0.0.3").every(node => node.y < child.y));
  assert.equal(graph.devices.find(device => device.id === "10.0.0.1").gateway, true);
  assert.equal(graph.unlinkedCount, 1);
  assert.equal(graph.networks[0].count, 4);
});

test("colors links by the upstream network, independently of inventory order or device threat scores", async () => {
  const networks = [network, { cidr: "10.1.0.0/24" }, { cidr: "10.2.0.0/24" }];
  const inventory = [
    host("10.0.0.1", { threat_score: 0 }),
    host("10.0.0.2", { threat_score: 100 }),
    host("10.1.0.1", { connected_network: "10.1.0.0/24" }),
    host("10.3.0.1", { connected_network: "10.3.0.0/24" }),
    host("10.9.0.1", { connected_network: null }),
    host("10.2.0.2", {
      connected_network: "10.2.0.0/24",
      upstream_devices: ["10.0.0.1", "10.0.0.2", "10.1.0.1", "10.3.0.1", "10.9.0.1"],
    }),
  ];
  const graph = await buildTopology(inventory, networks);
  const color = source => graph.edges.find(edge => edge.source === source).color;
  assert.equal(color("10.0.0.1"), color("10.0.0.2"));
  assert.equal(new Set(["10.0.0.1", "10.1.0.1", "10.3.0.1", "10.9.0.1"].map(color)).size, 4);
  assert.equal(color("10.9.0.1"), "#718096");
  const reordered = await buildTopology([...inventory].reverse(), [...networks].reverse());
  assert.deepEqual(reordered.edges.map(edge => [edge.id, edge.color]), graph.edges.map(edge => [edge.id, edge.color]));
});

test("nests every assigned container exactly once, preserving its own identity, network and edges", async () => {
  const containers = Array.from({ length: 19 }, (_, i) => host(`10.0.1.${i + 2}`, {
    icon: "DOCKER_CONTAINER", local_description: `Container ${i}`,
    docker_host: "10.0.0.2", connected_network: "10.0.1.0/24", connected_interface_name: "CONTAINERS",
    mac_address: `02:00:00:00:00:${String(i).padStart(2, "0")}`,
    upstream_devices: ["10.0.0.1"],
  }));
  const graph = await buildTopology([
    ...containers,
    host("10.0.0.2", { icon: "LINUX_SERVER", upstream_devices: ["10.0.0.1"] }),
    host("10.0.0.1", { icon: "FIREWALL" }),
  ], [network, { cidr: "10.0.1.0/24", firewall_interface_name: "CONTAINERS" }]);
  const server = graph.nodes.find(node => node.id === "10.0.0.2");
  assert.equal(graph.nodes.length, 2);
  assert.equal(server.containers.length, 19);
  assert.equal(graph.containerCount, 19);
  assert.equal(graph.devices.length, 21);
  assert.equal(graph.edges.length, 20);
  assert.equal(new Set(graph.devices.map(device => device.id)).size, 21);
  assert.ok(server.header.x > server.x && server.header.y > server.y);
  assert.ok(server.header.x + server.header.width < server.x + server.width);
  for (const container of server.containers) {
    assert.ok(container.x > server.x && container.x + container.width <= server.x + server.width);
    assert.ok(container.y >= server.header.y + server.header.height && container.y + container.height < server.y + server.height);
    assert.equal(container.network.name, "CONTAINERS");
    const original = containers.find(item => item.ip_address === container.id);
    assert.equal(container.host.mac_address, original.mac_address);
    assert.equal(container.name, original.local_description);
    assert.ok(graph.edges.find(edge => edge.target === container.id).path);
    assert.ok(server.containers.filter(other => other !== container).every(other => !overlaps(container, other)));
  }
  assert.equal(new Set(server.containers.map(container => container.x)).size, 1);
  assert.ok(server.containers.every((container, index) => !index ||
    container.y >= server.containers[index - 1].y + server.containers[index - 1].height));
});

test("keeps unlinked and orphaned devices visible without inventing gateway or Docker connections", async () => {
  const graph = await buildTopology([
    host("10.0.0.1", { icon: "FIREWALL" }),
    host("10.0.0.2", { icon: "DOCKER_CONTAINER", docker_host: "missing" }),
    host("10.0.0.3", { upstream_devices: ["missing", "10.0.0.3"] }),
    host(null, { mac_address: "00:00:00:00:00:04", connected_network: null }),
  ], [network]);
  assert.equal(graph.edges.length, 0);
  assert.equal(graph.nodes.length, 4);
  assert.equal(graph.unlinkedCount, 4);
  assert.equal(graph.containerCount, 0);
  assert.equal(graph.warnings.length, 3);
  assert.ok(graph.networks.some(item => item.id === "unassigned"));
});

test("handles connection cycles and downstream layers without losing links or overlapping nodes", async () => {
  const graph = await buildTopology([
    host("10.0.0.1", { upstream_devices: ["10.0.0.2"] }),
    host("10.0.0.2", { upstream_devices: ["10.0.0.1"] }),
    host("10.0.0.3", { upstream_devices: ["10.0.0.2"] }),
  ], [network]);
  assert.equal(graph.edges.length, 3);
  assert.ok(graph.warnings.some(warning => warning.includes("Connection cycle")));
  const downstream = graph.nodes.find(node => node.id === "10.0.0.3");
  const upstream = graph.nodes.find(node => node.id === "10.0.0.2");
  assert.ok(upstream.y + upstream.height < downstream.y);
  assert.ok(graph.edges.every(edge => edge.path.length > 0));
  assert.ok(graph.nodes.every(node => graph.nodes.filter(other => other !== node).every(other => !overlaps(node, other))));
});

test("lays out deterministically across inventory ordering and retains empty configured networks", async () => {
  const hosts = [
    host("10.0.0.2", { upstream_devices: ["10.0.0.1"] }),
    host("10.0.0.1"),
    host("10.2.0.4", { connected_network: "10.2.0.0/24", connected_interface_name: "OBSERVED" }),
  ];
  const localNetworks = [network, { cidr: "10.3.0.0/24", firewall_interface_name: "EMPTY" }];
  const first = await buildTopology(hosts, localNetworks);
  const second = await buildTopology([...hosts].reverse(), [...localNetworks].reverse());
  assert.equal(JSON.stringify(first), JSON.stringify(second));
  assert.ok(first.networks.some(item => item.name === "EMPTY" && item.count === 0));
  assert.ok(first.networks.some(item => item.name === "OBSERVED" && item.count === 1));
});

test("infers root, intermediate, endpoint and unlinked tiers from relationships, not device categories", async () => {
  const graph = await buildTopology([
    host("10.0.0.1"),
    host("10.0.0.2", { upstream_devices: ["10.0.0.1"] }),
    host("10.0.0.3", { upstream_devices: ["10.0.0.2"] }),
    host("10.0.0.4", { upstream_devices: ["10.0.0.3"] }),
    host("10.0.0.5", { upstream_devices: ["10.0.0.1"] }),
    host("10.0.0.6"),
  ], [network]);
  const [root, middle, downstream, endpoint, directEndpoint, unlinked] =
    ["1", "2", "3", "4", "5", "6"].map(last => graph.nodes.find(node => node.id === `10.0.0.${last}`));
  assert.ok(root.y < middle.y && middle.y < downstream.y && downstream.y < endpoint.y);
  assert.equal(endpoint.y, directEndpoint.y);
  assert.ok(unlinked.y > endpoint.y);
});

test("reports unusable identifiers and rejects duplicate inventory instead of silently dropping devices", async () => {
  const graph = await buildTopology([host(null)], []);
  assert.equal(graph.devices.length, 0);
  assert.equal(graph.warnings.length, 1);
  await assert.rejects(buildTopology([host("10.0.0.1"), host("10.0.0.1")], []), /Duplicate device identifier/);
});

const cutsBox = (a, b, box) => {
  const epsilon = .01;
  if (Math.abs(a.x - b.x) < epsilon) {
    return a.x > box.x + epsilon && a.x < box.x + box.width - epsilon &&
      Math.max(Math.min(a.y, b.y), box.y + epsilon) < Math.min(Math.max(a.y, b.y), box.y + box.height - epsilon);
  }
  return a.y > box.y + epsilon && a.y < box.y + box.height - epsilon &&
    Math.max(Math.min(a.x, b.x), box.x + epsilon) < Math.min(Math.max(a.x, b.x), box.x + box.width - epsilon);
};

test("connects endpoints and Docker hosts on the side facing the other device", async () => {
  for (const docker of [false, true]) {
    const inventory = [
      host("10.0.0.1", { icon: docker ? "LINUX_SERVER" : "FIREWALL" }),
      ...(docker ? [host("10.0.1.1", {
        icon: "DOCKER_CONTAINER", docker_host: "10.0.0.1",
      })] : []),
      ...Array.from({ length: 6 }, (_, index) =>
        host(`10.0.0.${index + 2}`, { upstream_devices: ["10.0.0.1"] })),
    ];
    const graph = await buildTopology(inventory, [network], 1280);
    const source = graph.devices.find(device => device.id === "10.0.0.1");
    for (const edge of graph.connections) {
      const target = graph.devices.find(device => device.id === edge.target);
      const points = edge.sections[0];
      const targetOnRight = target.x + target.width / 2 > source.x + source.width / 2;
      const sourceOnRight = source.x + source.width / 2 > target.x + target.width / 2;
      assert.equal(points.at(-1).x, sourceOnRight ? target.x + target.width : target.x);
      if (docker) assert.equal(points[0].x, targetOnRight ? source.x + source.width : source.x);
      for (let i = 1; i < points.length; i++) {
        assert.ok(points[i - 1].x === points[i].x || points[i - 1].y === points[i].y);
        assert.ok(graph.devices.every(device => !cutsBox(points[i - 1], points[i], device)));
      }
    }
  }
});

test("routes Docker group feeds from either side without crossing cards", async () => {
  const inventory = [
    host("10.0.0.1"), host("10.0.0.2"),
    host("10.0.0.3", { icon: "LINUX_SERVER", upstream_devices: ["10.0.0.1", "10.0.0.2"] }),
    host("10.0.1.1", {
      icon: "DOCKER_CONTAINER", docker_host: "10.0.0.3",
      upstream_devices: ["10.0.0.1", "10.0.0.2"],
    }),
  ];
  for (const width of [1280, 342]) {
    const graph = await buildTopology(inventory, [network], width);
    const node = graph.nodes.find(item => item.id === "10.0.0.3");
    for (const edge of graph.connections.filter(item => item.groupId)) {
      const source = graph.devices.find(device => device.id === edge.source);
      const points = edge.sections[0];
      const fromRight = source.x + source.width / 2 > node.x + node.width / 2;
      assert.equal(points.at(-3).x, fromRight ? node.x + node.width + 12 : node.x - 12);
      for (let i = 1; i < points.length; i++) {
        assert.ok(points[i].x >= 0 && points[i].x <= width);
        assert.ok(points[i - 1].x === points[i].x || points[i - 1].y === points[i].y);
        assert.ok(graph.devices.every(device => !cutsBox(points[i - 1], points[i], device)));
      }
    }
    if (width === 1280) {
      assert.equal(new Set(graph.connections.filter(edge => edge.groupId)
        .map(edge => edge.sections[0].at(-3).x)).size, 2);
    }
  }
});

test("groups containers into responsive VLAN columns with one connection per recorded upstream and column", async () => {
  const networks = [
    network,
    { cidr: "10.1.0.0/24", firewall_interface_name: "VLAN20", router: "10.1.0.1" },
    { cidr: "10.2.0.0/24", firewall_interface_name: "VLAN40", router: "10.2.0.1" },
  ];
  const inventory = [
    host("10.0.0.1"),
    host("10.1.0.1", { connected_network: networks[1].cidr }),
    host("10.2.0.1", { connected_network: networks[2].cidr }),
    host("10.0.0.10", { icon: "LINUX_SERVER", upstream_devices: ["10.0.0.1"] }),
    ...Array.from({ length: 3 }, (_, index) => host(`10.1.0.${index + 10}`, {
      icon: "DOCKER_CONTAINER", docker_host: "10.0.0.10", connected_network: networks[1].cidr,
      upstream_devices: index ? ["10.1.0.1"] : ["10.1.0.1", "10.2.0.1"],
    })),
    host("10.1.0.13", {
      icon: "DOCKER_CONTAINER", docker_host: "10.0.0.10", connected_network: networks[1].cidr,
    }),
    host("10.2.0.10", {
      icon: "DOCKER_CONTAINER", docker_host: "10.0.0.10", connected_network: networks[2].cidr,
      upstream_devices: ["10.2.0.1"],
    }),
    host("10.9.0.10", { icon: "DOCKER_CONTAINER", docker_host: "10.0.0.10", connected_network: null }),
  ];
  const desktop = await buildTopology(inventory, networks, 1500);
  const mobile = await buildTopology(inventory, networks, 342);
  const server = graph => graph.nodes.find(node => node.id === "10.0.0.10");
  assert.equal(new Set(server(desktop).containerGroups.map(group => group.x)).size, 3);
  assert.equal(new Set(server(mobile).containerGroups.map(group => group.x)).size, 1);
  assert.ok(mobile.height > desktop.height);
  for (const graph of [desktop, mobile]) {
    const node = server(graph);
    const groups = node.containerGroups;
    assert.deepEqual(groups.map(group => group.network.name), ["VLAN20", "VLAN40", "Unassigned network"]);
    assert.equal(graph.edges.length, 6);
    assert.equal(graph.connections.length, 4);
    assert.equal(graph.connections.filter(connection => connection.groupId).length, 3);
    assert.equal(new Set(groups.flatMap(group => group.containers.map(container => container.id))).size, 6);
    assert.ok(groups.every(group => new Set(group.containers.map(container => container.x)).size === 1 &&
      group.containers.every(container => container.network.id === group.network.id &&
        container.y >= group.y + group.height + 8)));
    assert.ok([...groups, ...node.containers].every(box =>
      box.x > node.x && box.x + box.width < node.x + node.width &&
      box.y > node.header.y + node.header.height && box.y + box.height < node.y + node.height));
    assert.ok(graph.connections.every(connection => !connection.deviceIds.includes("10.1.0.13") &&
      !connection.deviceIds.includes("10.9.0.10")));
    assert.ok(graph.devices.every(device => device.x >= 0 && device.x + device.width <= graph.width &&
      graph.devices.filter(other => other !== device).every(other => !overlaps(device, other))));
    for (const connection of graph.connections) {
      if (connection.groupId) {
        const group = groups.find(group => group.id === connection.groupId);
        assert.deepEqual(connection.sections[0].at(-1), { x: group.x + group.width / 2, y: group.y });
      }
      for (const points of connection.sections) {
        for (let i = 1; i < points.length; i++) {
          assert.ok([...graph.devices, ...groups].every(box => !cutsBox(points[i - 1], points[i], box)));
        }
      }
    }
  }
});

test("places Docker hosts with their directly connected siblings even when their containers use another VLAN", async () => {
  const vlan60 = { cidr: "10.60.0.0/24", firewall_interface_name: "VLAN60", router: "10.60.0.1" };
  const counts = [[4, 0], [1, 5], [2, 2]];
  const inventory = [
    host("10.0.0.1"),
    host("10.60.0.1", { connected_network: vlan60.cidr }),
    host("10.0.0.5", { upstream_devices: ["10.0.0.1"] }),
    ...counts.flatMap(([local, remote], index) => [
      host(`10.0.0.${index + 10}`, { icon: "LINUX_SERVER", upstream_devices: ["10.0.0.1"] }),
      ...Array.from({ length: local + remote }, (_, container) => host(`10.${index + 1}.1.${container + 1}`, {
        icon: "DOCKER_CONTAINER", docker_host: `10.0.0.${index + 10}`,
        connected_network: container < local ? network.cidr : vlan60.cidr,
        upstream_devices: [container < local ? "10.0.0.1" : "10.60.0.1"],
      })),
    ]),
  ];
  const graph = await buildTopology(inventory, [network, vlan60], 1377);
  const center = id => { const node = graph.nodes.find(node => node.id === id); return node.x + node.width / 2; };
  const endpoint = graph.nodes.find(node => node.id === "10.0.0.5");
  for (const id of ["10.0.0.10", "10.0.0.11", "10.0.0.12"]) {
    const dockerHost = graph.nodes.find(node => node.id === id);
    assert.equal(center(id), center(endpoint.id));
    assert.ok(dockerHost.y > endpoint.y);
  }
  assert.equal(graph.nodes.find(node => node.id === "10.0.0.11").header.network.id, network.cidr);
  assert.ok(graph.edges.some(edge => edge.source === "10.0.0.1" && edge.target === "10.0.0.11"));
  assert.ok(graph.nodes.every(node => graph.nodes.filter(other => other !== node).every(other => !overlaps(node, other))));
  const reordered = await buildTopology([...inventory].reverse(), [vlan60, network], 1377);
  assert.equal(JSON.stringify(graph), JSON.stringify(reordered));
});

test("keeps dense fan-out top-down and readable within the page, with routes clear of device boxes", async () => {
  const graph = await buildTopology([
    host("10.0.0.1", { icon: "FIREWALL" }),
    host("10.0.0.2", { icon: "NETWORK_SWITCH", upstream_devices: ["10.0.0.1"] }),
    host("10.0.0.3", { icon: "LINUX_SERVER", upstream_devices: ["10.0.0.2"] }),
    ...Array.from({ length: 12 }, (_, index) => host(`10.0.0.${index + 10}`, { upstream_devices: ["10.0.0.2"] })),
    ...Array.from({ length: 21 }, (_, index) => host(`10.0.1.${index + 10}`, {
      icon: "DOCKER_CONTAINER", docker_host: "10.0.0.3", upstream_devices: ["10.0.0.2"],
    })),
  ], [network]);
  const devices = new Map(graph.devices.map(device => [device.id, device]));
  const group = graph.nodes.find(node => node.containers.length);
  assert.ok(group.width <= graph.width);
  assert.ok(graph.devices.every(device => device.width <= 220 && device.height === 52));
  assert.ok(graph.nodes.every(node => graph.nodes.filter(other => other !== node).every(other => !overlaps(node, other))));
  for (const edge of graph.edges) {
    const source = devices.get(edge.source);
    const target = devices.get(edge.target);
    assert.ok(source.y + source.height < target.y, `${edge.source} must be above ${edge.target}`);
    for (const points of edge.sections) {
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1], b = points[i];
        assert.ok(a.x === b.x || a.y === b.y, "Connections must be orthogonal");
        for (const device of graph.devices) {
          assert.ok(!cutsBox(a, b, device), `${edge.source} to ${edge.target} crosses ${device.id}`);
        }
      }
    }
  }
  const containerLinks = graph.edges.filter(edge => devices.get(edge.target).parentId);
  assert.equal(new Set(containerLinks.map(edge => JSON.stringify(edge.sections[0].slice(0, -3)))).size, 1);
});

test("reflows devices and nested containers to mobile width without scaling or horizontal overflow", async () => {
  const inventory = [
    host("10.0.0.1", { icon: "FIREWALL" }),
    host("10.0.0.2", { icon: "NETWORK_SWITCH", upstream_devices: ["10.0.0.1"] }),
    host("10.0.0.3", { icon: "LINUX_SERVER", upstream_devices: ["10.0.0.2"] }),
    ...Array.from({ length: 8 }, (_, index) => host(`10.0.1.${index + 10}`, {
      icon: "DOCKER_CONTAINER", docker_host: "10.0.0.3", upstream_devices: ["10.0.0.2", "10.0.0.1"],
    })),
  ];
  const desktop = await buildTopology(inventory, [network], 1280);
  const mobile = await buildTopology(inventory, [network], 342);
  assert.equal(mobile.width, 342);
  assert.equal(mobile.height, desktop.height);
  assert.equal(new Set(desktop.nodes.find(node => node.containers.length).containers.map(device => device.x)).size, 1);
  assert.equal(new Set(mobile.nodes.find(node => node.containers.length).containers.map(device => device.x)).size, 1);
  assert.equal(mobile.devices.length, desktop.devices.length);
  assert.equal(mobile.edges.length, desktop.edges.length);
  for (const device of [...mobile.devices, ...mobile.nodes]) {
    assert.ok(device.x >= 0 && device.x + device.width <= 342, `${device.id} exceeds page width`);
    if (!device.containers?.length) assert.equal(device.height, 52);
  }
  for (const edge of mobile.edges) {
    for (const points of edge.sections) {
      for (let i = 1; i < points.length; i++) {
        assert.ok(points[i].x >= 0 && points[i].x <= 342);
        for (const device of mobile.devices) assert.ok(!cutsBox(points[i - 1], points[i], device));
      }
    }
  }
});

test("expands upstream tiers horizontally but stacks endpoints vertically when space is limited", async () => {
  const graph = await buildTopology([
    host("10.0.0.1"),
    host("10.0.0.50"),
    host("10.0.0.2", { upstream_devices: ["10.0.0.1"] }),
    host("10.0.0.3", { upstream_devices: ["10.0.0.1"] }),
    host("10.0.0.51", { upstream_devices: ["10.0.0.50"] }),
    ...["10", "11", "12"].map(last => host(`10.0.0.${last}`, { upstream_devices: ["10.0.0.2"] })),
    host("10.0.0.30", { upstream_devices: ["10.0.0.3"] }),
    host("10.0.0.52", { upstream_devices: ["10.0.0.51"] }),
  ], [network], 760);
  const device = last => graph.devices.find(item => item.id === `10.0.0.${last}`);
  assert.equal(device("1").y, device("50").y);
  assert.notEqual(device("1").x, device("50").x);
  assert.equal(device("2").y, device("3").y);
  assert.notEqual(device("2").x, device("3").x);
  const endpoints = ["10", "11", "12"].map(device);
  assert.equal(new Set(endpoints.map(item => item.x)).size, 1);
  assert.ok(endpoints.every((item, index) => item.list &&
    (!index || item.y >= endpoints[index - 1].y + endpoints[index - 1].height)));
});

test("keeps endpoints in one column on desktop and mobile", async () => {
  const inventory = [
    host("10.0.0.1"),
    ...Array.from({ length: 7 }, (_, index) => host(`10.0.1.${index + 1}`, { upstream_devices: ["10.0.0.1"] })),
  ];
  const desktop = await buildTopology(inventory, [network], 1280);
  const mobile = await buildTopology(inventory, [network], 342);
  const endpoints = graph => graph.devices.filter(device => device.list);
  assert.equal(new Set(endpoints(desktop).map(device => device.x)).size, 1);
  assert.equal(new Set(endpoints(mobile).map(device => device.x)).size, 1);
  for (const graph of [desktop, mobile]) {
    const items = endpoints(graph).sort((a, b) => a.y - b.y);
    assert.ok(items.every((item, index) => !index || item.y >= items[index - 1].y + items[index - 1].height));
    assert.ok(graph.devices.every(device => device.width <= 220));
    assert.ok(graph.devices.every(device => graph.devices.filter(other => other !== device).every(other => !overlaps(device, other))));
  }
});

test("stacks Docker hosts after their sibling endpoints while keeping each container list in one column", async () => {
  const inventory = [
    ...["1", "2", "3"].map(last => host(`10.0.0.${last}`)),
    host("10.0.0.12", { upstream_devices: ["10.0.0.1"] }),
    ...["10", "11"].flatMap((last, index) => [
      host(`10.0.0.${last}`, { icon: "LINUX_SERVER", upstream_devices: ["10.0.0.1"] }),
      ...Array.from({ length: 3 + index * 2 }, (_, container) => host(`10.0.${index + 1}.${container + 1}`, {
        icon: "DOCKER_CONTAINER", docker_host: `10.0.0.${last}`,
        upstream_devices: ["10.0.0.1", "10.0.0.2"],
      })),
    ]),
    ...["2", "3"].flatMap(upstream => ["1", "2"].map(last =>
      host(`10.0.${upstream}0.${last}`, { upstream_devices: [`10.0.0.${upstream}`] }))),
  ];
  const desktop = await buildTopology(inventory, [network], 1377);
  const mobile = await buildTopology(inventory, [network], 342);
  const hosts = graph => graph.nodes.filter(node => node.containers.length);
  for (const graph of [desktop, mobile]) {
    const [first, second] = hosts(graph).sort((a, b) => a.y - b.y);
    const endpoint = graph.nodes.find(node => node.id === "10.0.0.12");
    assert.ok(first.y >= endpoint.y + endpoint.height);
    assert.ok(second.y >= first.y + first.height);
    assert.equal(first.x + first.width / 2, endpoint.x + endpoint.width / 2);
    assert.equal(second.x + second.width / 2, endpoint.x + endpoint.width / 2);
    for (const node of hosts(graph)) {
      assert.equal(new Set(node.containers.map(container => container.x)).size, 1);
      assert.ok(node.containers.every((container, index) =>
        container.x > node.x && container.x + container.width < node.x + node.width &&
        container.y > node.header.y + node.header.height &&
        container.y + container.height < node.y + node.height &&
        (!index || container.y >= node.containers[index - 1].y + node.containers[index - 1].height)));
    }
    assert.ok(graph.nodes.every(node => node.x >= 0 && node.x + node.width <= graph.width &&
      graph.nodes.filter(other => other !== node).every(other => !overlaps(node, other))));
    for (const edge of graph.edges) {
      for (const points of edge.sections) {
        for (let i = 1; i < points.length; i++) {
          assert.ok(graph.devices.every(device => !cutsBox(points[i - 1], points[i], device)));
        }
      }
    }
  }
});

test("uses measured card heights when stacking devices and routing connections", async () => {
  const inventory = [
    host("10.0.0.1"),
    host("10.0.0.2", { icon: "LINUX_SERVER", upstream_devices: ["10.0.0.1"] }),
    host("10.0.0.3", { upstream_devices: ["10.0.0.1"] }),
    ...["10", "11"].map(last => host(`10.0.1.${last}`, {
      icon: "DOCKER_CONTAINER", docker_host: "10.0.0.2", upstream_devices: ["10.0.0.1"],
    })),
  ];
  const draft = await buildTopology(inventory, [network]);
  const measurements = new Map(draft.devices.map((device, index) => [
    device.id, { width: device.width, height: 96 + index * 24 },
  ]));
  const graph = await buildTopology(inventory, [network], 1280, measurements);
  for (const device of graph.devices) {
    assert.equal(device.height, measurements.get(device.id).height);
    assert.ok(graph.devices.filter(other => other !== device).every(other => !overlaps(device, other)));
  }
  for (const edge of graph.edges) {
    for (const points of edge.sections) {
      for (let i = 1; i < points.length; i++) {
        assert.ok(graph.devices.every(device => !cutsBox(points[i - 1], points[i], device)));
      }
    }
  }
});

test("spreads compact upstream cards across the available page width", async () => {
  const graph = await buildTopology([
    ...Array.from({ length: 5 }, (_, i) => host(`10.0.0.${i + 1}`)),
    ...Array.from({ length: 5 }, (_, i) => host(`10.0.1.${i + 1}`, { upstream_devices: [`10.0.0.${i + 1}`] })),
  ], [network], 1800);
  const roots = graph.devices.filter(device => !device.list).sort((a, b) => a.x - b.x);
  assert.ok(roots[0].x + roots[0].width / 2 < graph.width * .15);
  assert.ok(roots.at(-1).x + roots.at(-1).width / 2 > graph.width * .85);
});

test("renders named cards with visible IP addresses and the host-list threat colors", async () => {
  const riskExports = {};
  runInNewContext(ts.transpileModule(
    readFileSync(new URL("../src/utils/threatscore.ts", import.meta.url), "utf8"),
    { compilerOptions: { module: ts.ModuleKind.CommonJS } }
  ).outputText, { exports: riskExports });
  const card = parse(readFileSync(new URL("../src/components/topology/TopologyDeviceCard.vue", import.meta.url), "utf8"));
  const cardScript = compileScript(card.descriptor, { id: "topology-risk-test", inlineTemplate: true });
  const cardExports = {};
  runInNewContext(ts.transpileModule(cardScript.content, {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText, {
    exports: cardExports,
    require: name => {
      if (name === "vue") return vue;
      if (name === "@/utils/threatscore") return riskExports;
      assert.equal(name, "@/components/base/InlineSvg.vue");
      return { default: vue.defineComponent({
        props: ["color"], setup: props => () => vue.h("svg", { fill: props.color }),
      }) };
    },
  });
  const graph = await buildTopology([host("10.0.0.1", { local_description: "Firewall", mac_address: "02:00:00:00:00:01" })], [network]);
  const renderCard = async device => {
    const app = vue.createSSRApp(cardExports.default, { device });
    app.component("v-card", { setup: (_, context) => () => vue.h("a", context.slots.default?.()) });
    app.component("v-tooltip", { setup: (_, context) => () => vue.h("aside", context.slots.default?.()) });
    return renderToString(app);
  };
  for (const [score, color] of [[0, "#00C853"], [24, "#FFD600"], [25, "#FF9800"], [50, "#FF9800"], [51, "#F44336"], [75, "#F44336"], [76, "#B71C1C"]]) {
    const device = { ...graph.devices[0], host: { ...graph.devices[0].host, threat_score: score } };
    const html = await renderCard(device);
    assert.ok(html.includes(`fill="${color}"`), `Threat score ${score} must render ${color}`);
    const bubble = html.match(/<a[^>]*>([\s\S]*?)<aside/)[1];
    assert.match(bubble, />Firewall<\/span>/);
    assert.match(bubble, /class="device-ip"[^>]*>10\.0\.0\.1<\/span>/);
    assert.doesNotMatch(bubble, /02:00:00:00:00:01|Upstream/i);
  }
  for (const [name, expected] of [
    ["12345678901234567890", "12345678901234567890"],
    ["12345678901234567890-extra", "12345678901234567890\u2026"],
    ["\u{1F4BB}".repeat(21), `${"\u{1F4BB}".repeat(20)}\u2026`],
  ]) {
    const html = await renderCard({ ...graph.devices[0], name });
    const bubble = html.match(/<a[^>]*>([\s\S]*?)<aside/)[1];
    assert.ok(bubble.includes(`>${expected}</span>`));
    assert.ok(html.slice(html.indexOf("<aside")).includes(name), "Tooltip must retain the full name");
  }
});

const view = parse(readFileSync(new URL("../src/views/TopologyView.vue", import.meta.url), "utf8"));
const viewScript = compileScript(view.descriptor, { id: "topology-view-test" });
const createView = (services) => {
  const errors = [];
  const imports = {
    vue: { ...vue, onMounted() {}, onBeforeUnmount() {} },
    "@/components/topology/TopologyDeviceCard.vue": {},
    "@/services/hosts": services,
    "@/services/settings": { getLocalNetworks: async () => [network] },
    "@/utils/topology": { buildTopology },
    "@/stores/notification": { useNotificationStore: () => ({ showError: message => errors.push(message) }) },
  };
  const { outputText } = ts.transpileModule(viewScript.content, {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  });
  const exports = {};
  runInNewContext(outputText, {
    exports, console: { error() {} },
    require: name => {
      assert.ok(name in imports, `Unexpected import: ${name}`);
      return imports[name];
    },
  });
  const scope = vue.effectScope();
  const state = scope.run(() => exports.default.setup({}, { expose() {} }));
  return { state, errors, stop: () => scope.stop() };
};

test("dims unrelated shared trunks as one layer behind the focused device's connections", async () => {
  const containers = Array.from({ length: 20 }, (_, index) => host(`10.0.1.${index + 1}`, {
    icon: "DOCKER_CONTAINER", docker_host: "10.0.0.2", upstream_devices: ["10.0.0.1"],
  }));
  const inventory = [
    host("10.0.0.1"),
    host("10.0.0.2", { icon: "LINUX_SERVER", upstream_devices: ["10.0.0.1"] }),
    host("10.0.0.3"),
    ...containers,
  ];
  const view = createView({ getLocalhosts: async () => ({ data: inventory }) });
  try {
    await view.state.refresh();
    const edgeCount = view.state.graph.value.connections.length;
    view.state.focusedId.value = containers.at(-1).ip_address;
    const [muted, highlighted] = view.state.connectionLayers.value;
    assert.equal(muted.muted, true);
    assert.equal(muted.edges.length, edgeCount - 1);
    assert.equal(highlighted.muted, false);
    assert.equal(highlighted.edges.length, 1);
    assert.ok(highlighted.edges[0].deviceIds.includes(containers.at(-1).ip_address));

    view.state.focusedId.value = "10.0.0.1";
    assert.equal(view.state.connectionLayers.value[0].edges.length, 0);
    assert.equal(view.state.connectionLayers.value[1].edges.length, edgeCount);

    view.state.focusedId.value = "10.0.0.3";
    assert.equal(view.state.connectionLayers.value[0].muted, true);
    assert.equal(view.state.connectionLayers.value[0].edges.length, edgeCount);
    assert.equal(view.state.connectionLayers.value[1].edges.length, 0);

    view.state.focusedId.value = null;
    assert.equal(view.state.connectionLayers.value[0].muted, false);
    assert.equal(view.state.connectionLayers.value[0].edges.length, edgeCount);
    assert.equal(view.state.connectionLayers.value[1].edges.length, 0);
  } finally {
    view.stop();
  }
});

test("refresh failures and invalid payloads preserve the last valid snapshot and can recover to an empty inventory", async () => {
  let response = [host("10.0.0.1")];
  const view = createView({ getLocalhosts: async () => ({ data: response }) });
  try {
    await view.state.refresh();
    view.state.page.value = { clientWidth: 342, querySelectorAll: () => [] };
    await view.state.resizeLayout();
    assert.equal(view.state.graph.value.width, 342);
    assert.equal(view.state.graph.value.devices.length, 1);
    const snapshot = view.state.updatedAt.value;
    for (const invalid of [{ error: "Database unavailable" }, [host("10.0.0.2"), host("10.0.0.2")]]) {
      response = invalid;
      await view.state.refresh();
      assert.equal(view.state.graph.value.devices[0].id, "10.0.0.1");
      assert.equal(view.state.updatedAt.value, snapshot);
      assert.match(view.state.error.value, /previous snapshot/);
      assert.equal(view.state.loading.value, false);
    }
    assert.equal(view.errors.length, 2);
    response = [];
    await view.state.refresh();
    assert.equal(view.state.error.value, "");
    assert.equal(view.state.graph.value.devices.length, 0);
  } finally {
    view.stop();
  }
});

