import type { LocalNetworkOption } from "@/services/settings";
interface Point { x: number; y: number }

export interface TopologyHost {
  ip_address: string | null;
  mac_address: string | null;
  local_description: string | null;
  icon: string | null;
  ip6_address?: string | null;
  upstream_devices?: string[] | null;
  docker_host?: string | null;
  connected_network?: string | null;
  connected_interface_name?: string | null;
  threat_score?: number | null;
}

export interface TopologyNetwork {
  id: string;
  name: string;
  cidr: string;
  router?: string;
  count: number;
}

export interface TopologyDevice {
  id: string;
  name: string;
  host: TopologyHost;
  network: TopologyNetwork;
  gateway: boolean;
  parentId?: string;
  list?: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface TopologyNode extends TopologyDevice {
  header: TopologyDevice;
  containers: TopologyDevice[];
  containerGroups: TopologyContainerGroup[];
}

export interface TopologyContainerGroup {
  id: string;
  network: TopologyNetwork;
  color: string;
  containers: TopologyDevice[];
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface TopologyEdge {
  id: string;
  source: string;
  target: string;
  color: string;
  path: string;
  sections: Point[][];
}

export interface TopologyConnection extends TopologyEdge {
  groupId?: string;
  deviceIds: string[];
}

export interface TopologyGraph {
  devices: TopologyDevice[];
  nodes: TopologyNode[];
  edges: TopologyEdge[];
  connections: TopologyConnection[];
  networks: TopologyNetwork[];
  warnings: string[];
  width: number;
  height: number;
  unlinkedCount: number;
  containerCount: number;
}

export interface TopologyMeasurement {
  width: number;
  height: number;
}

const normalize = (identifier: string) => identifier.trim().toLowerCase();
const compare = (a: TopologyDevice, b: TopologyDevice) =>
  a.network.id.localeCompare(b.network.id, undefined, { numeric: true }) ||
  a.name.localeCompare(b.name, undefined, { numeric: true }) || a.id.localeCompare(b.id);

const pointKey = (point: Point) => `${point.x},${point.y}`;
const intersects = (a: Point, b: Point, box: TopologyDevice, margin = 8) =>
  a.x === b.x
    ? a.x > box.x - margin && a.x < box.x + box.width + margin &&
      Math.max(Math.min(a.y, b.y), box.y - margin) < Math.min(Math.max(a.y, b.y), box.y + box.height + margin)
    : a.y > box.y - margin && a.y < box.y + box.height + margin &&
      Math.max(Math.min(a.x, b.x), box.x - margin) < Math.min(Math.max(a.x, b.x), box.x + box.width + margin);

// Route through the spaces between responsive rows, never through device boxes.
const createRouter = (nodes: TopologyNode[], terminals: Point[], width: number, height: number) => {
  const xs = [...new Set([0, width, ...nodes.flatMap(node => [node.x - 12, node.x + node.width + 12]), ...terminals.map(point => point.x)])].sort((a, b) => a - b);
  const ys = [...new Set([0, height, ...nodes.flatMap(node => [node.y - 12, node.y + node.height + 12]), ...terminals.map(point => point.y)])].sort((a, b) => a - b);
  const visibility = new Map<string, boolean>();
  const used = new Map<string, Set<string>>();
  return (start: Point, end: Point, source: string): Point[] => {
    const startX = xs.indexOf(start.x), startY = ys.indexOf(start.y);
    type Step = { x: number; y: number; direction: number; cost: number; estimate: number; previous?: Step };
    const first: Step = { x: startX, y: startY, direction: 0, cost: 0, estimate: 0 };
    const queue = [first];
    const costs = new Map<string, number>();
    let finish: Step | undefined;
    while (queue.length) {
      let best = 0;
      for (let i = 1; i < queue.length; i++) if (queue[i].estimate < queue[best].estimate) best = i;
      const step = queue.splice(best, 1)[0];
      const a = { x: xs[step.x], y: ys[step.y] };
      if (a.x === end.x && a.y === end.y) { finish = step; break; }
      for (const [x, y, direction] of [[step.x - 1, step.y, 1], [step.x + 1, step.y, 1], [step.x, step.y - 1, 2], [step.x, step.y + 1, 2]]) {
        if (x < 0 || y < 0 || x >= xs.length || y >= ys.length) continue;
        const b = { x: xs[x], y: ys[y] };
        if (b.y < Math.min(start.y, end.y) || b.y > Math.max(start.y, end.y)) continue;
        const segment = [pointKey(a), pointKey(b)].sort().join("|");
        if (!visibility.has(segment)) visibility.set(segment, !nodes.some(node => intersects(a, b, node)));
        if (!visibility.get(segment)) continue;
        const cost = step.cost + Math.abs(a.x - b.x) + Math.abs(a.y - b.y) +
          (step.direction && step.direction !== direction ? 24 : 0) +
          (used.has(segment) && !used.get(segment)!.has(source) ? 5000 : 0);
        const key = `${x},${y},${direction}`;
        if (cost >= (costs.get(key) ?? Infinity)) continue;
        costs.set(key, cost);
        queue.push({ x, y, direction, cost, estimate: cost + Math.abs(b.x - end.x) + Math.abs(b.y - end.y), previous: step });
      }
    }
    if (!finish) throw new Error("Unable to route a recorded upstream connection.");
    const points: Point[] = [];
    for (let step: Step | undefined = finish; step; step = step.previous) points.unshift({ x: xs[step.x], y: ys[step.y] });
    for (let i = 1; i < points.length; i++) {
      const key = [pointKey(points[i - 1]), pointKey(points[i])].sort().join("|");
      if (!used.has(key)) used.set(key, new Set());
      used.get(key)!.add(source);
    }
    return points.filter((point, index) => !index || index === points.length - 1 ||
      !((points[index - 1].x === point.x && point.x === points[index + 1].x) ||
        (points[index - 1].y === point.y && point.y === points[index + 1].y)));
  };
};

const roundedPath = (points: Point[]) => {
  const clean = points.filter((point, index) => !index || pointKey(point) !== pointKey(points[index - 1]));
  if (!clean.length) return "";
  let path = `M ${clean[0].x} ${clean[0].y}`;
  for (let i = 1; i < clean.length - 1; i++) {
    const previous = clean[i - 1], point = clean[i], next = clean[i + 1];
    const before = Math.hypot(point.x - previous.x, point.y - previous.y);
    const after = Math.hypot(next.x - point.x, next.y - point.y);
    const radius = Math.min(8, before / 2, after / 2);
    path += ` L ${point.x - (point.x - previous.x) / before * radius} ${point.y - (point.y - previous.y) / before * radius}`;
    path += ` Q ${point.x} ${point.y} ${point.x + (next.x - point.x) / after * radius} ${point.y + (next.y - point.y) / after * radius}`;
  }
  const end = clean[clean.length - 1];
  return `${path} L ${end.x} ${end.y}`;
};

export async function buildTopology(hosts: TopologyHost[], localNetworks: LocalNetworkOption[], availableWidth = 1280, measurements?: ReadonlyMap<string, TopologyMeasurement>): Promise<TopologyGraph> {
  const warnings: string[] = [];
  const networks: TopologyNetwork[] = [...localNetworks]
    .sort((a, b) => a.cidr.localeCompare(b.cidr, undefined, { numeric: true }))
    .map(network => ({
      id: network.cidr,
      name: network.firewall_interface_name || "Local network",
      cidr: network.cidr,
      router: network.router,
      count: 0,
    }));
  const unassigned: TopologyNetwork = {
    id: "unassigned", name: "Unassigned network", cidr: "", count: 0,
  };
  const devices: TopologyDevice[] = [];
  const byId = new Map<string, TopologyDevice>();
  const macAliases = new Map<string, TopologyDevice | null>();

  for (const host of [...hosts].sort((a, b) =>
    (a.ip_address || a.mac_address || "").localeCompare(b.ip_address || b.mac_address || "")
  )) {
    const id = (host.ip_address || host.mac_address || "").trim();
    if (!id) {
      warnings.push(`${host.local_description || "A device"} has no IP or MAC identifier and cannot be placed.`);
      continue;
    }
    if (byId.has(normalize(id))) throw new Error(`Duplicate device identifier: ${id}`);
    let network = networks.find(item => host.connected_network && item.cidr === host.connected_network) ??
      networks.find(item => host.connected_interface_name &&
        item.name.toLowerCase() === host.connected_interface_name.toLowerCase()) ??
      networks.find(item => item.router && item.router === host.ip_address);
    if (!network && (host.connected_network || host.connected_interface_name)) {
      const networkId = host.connected_network || `interface:${host.connected_interface_name?.toLowerCase()}`;
      network = networks.find(item => item.id === networkId);
      if (!network) {
        network = {
          id: networkId,
          name: host.connected_interface_name || "Observed network",
          cidr: host.connected_network || "",
          count: 0,
        };
        networks.push(network);
      }
    }
    network ??= unassigned;
    network.count++;
    const device: TopologyDevice = {
      id, host, network, name: host.local_description || id,
      gateway: network.router === host.ip_address,
      x: 0, y: 0, width: 170, height: 40,
    };
    devices.push(device);
    byId.set(normalize(id), device);
    if (host.mac_address) {
      const mac = normalize(host.mac_address);
      macAliases.set(mac, macAliases.has(mac) ? null : device);
    }
  }
  if (unassigned.count) networks.push(unassigned);
  const lineColors = ["#7f9db8", "#a18bb4", "#729e99", "#b09a78", "#838fbb", "#b08492", "#81a5ad", "#9ba482"];
  const networkColors = new Map([...networks].filter(network => network !== unassigned)
    .sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }))
    .map((network, index) => [network.id, lineColors[index % lineColors.length]]));
  networkColors.set(unassigned.id, "#718096");
  const resolve = (identifier: string) => byId.get(normalize(identifier)) ?? macAliases.get(normalize(identifier));

  for (const device of devices) {
    if (device.host.icon !== "DOCKER_CONTAINER" || !device.host.docker_host) continue;
    const parent = resolve(device.host.docker_host);
    if (!parent || parent === device || parent.host.icon === "DOCKER_CONTAINER") {
      warnings.push(`${device.name}: Docker host ${device.host.docker_host} is unavailable or invalid; shown separately.`);
      continue;
    }
    device.parentId = parent.id;
  }
  const nodes: TopologyNode[] = devices.filter(device => !device.parentId)
    .map(device => {
      const containers = devices.filter(child => child.parentId === device.id).sort(compare);
      const groups = new Map<string, TopologyContainerGroup>();
      for (const container of containers) {
        const network = container.network;
        if (!groups.has(network.id)) groups.set(network.id, {
          id: JSON.stringify(["container-network", device.id, network.id]),
          network, color: networkColors.get(network.id)!, containers: [],
          x: 0, y: 0, width: 0, height: 28,
        });
        groups.get(network.id)!.containers.push(container);
      }
      return { ...device, header: device, containers, containerGroups: [...groups.values()] };
    })
    .sort(compare);
  const nodeById = new Map(nodes.map(node => [node.id, node]));
  const owner = (device: TopologyDevice) => device.parentId || device.id;
  const edges: TopologyEdge[] = [];
  const edgeIds = new Set<string>();
  for (const target of devices) {
    for (const identifier of target.host.upstream_devices ?? []) {
      const source = resolve(identifier);
      if (!source || source === target) {
        warnings.push(`${target.name}: upstream device ${identifier} is unavailable or self-referencing.`);
        continue;
      }
      const id = JSON.stringify([source.id, target.id]);
      if (edgeIds.has(id)) continue;
      edgeIds.add(id);
      edges.push({ id, source: source.id, target: target.id, color: networkColors.get(source.network.id)!, path: "", sections: [] });
    }
  }

  // Report cycles rather than implying that every link in a cycle can point down.
  const adjacency = new Map(nodes.map(node => [node.id, new Set<string>()]));
  const connected = new Set<string>();
  for (const edge of edges) {
    const source = owner(byId.get(normalize(edge.source))!);
    const target = owner(byId.get(normalize(edge.target))!);
    connected.add(source);
    connected.add(target);
    if (source !== target) adjacency.get(source)!.add(target);
  }
  let nextIndex = 0;
  const indices = new Map<string, number>();
  const lows = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const components: string[][] = [];
  const visit = (id: string) => {
    indices.set(id, nextIndex);
    lows.set(id, nextIndex++);
    stack.push(id);
    onStack.add(id);
    for (const target of adjacency.get(id)!) {
      if (!indices.has(target)) {
        visit(target);
        lows.set(id, Math.min(lows.get(id)!, lows.get(target)!));
      } else if (onStack.has(target)) {
        lows.set(id, Math.min(lows.get(id)!, indices.get(target)!));
      }
    }
    if (lows.get(id) === indices.get(id)) {
      const component: string[] = [];
      let member: string;
      do {
        member = stack.pop()!;
        onStack.delete(member);
        component.push(member);
      } while (member !== id);
      components.push(component);
    }
  };
  for (const node of nodes) if (!indices.has(node.id)) visit(node.id);
  components.forEach(component => {
    if (component.length > 1) warnings.push(`Connection cycle: ${component.map(id => nodeById.get(id)!.name).join(", ")}. All links are retained.`);
  });
  const feeds = new Map<string, { id: string; source: string; owner: string; index: number }>();
  const feedKey = (source: string, parent: string) => JSON.stringify([source, parent]);
  for (const edge of edges) {
    const target = byId.get(normalize(edge.target))!;
    if (target.parentId) {
      const key = feedKey(edge.source, target.parentId);
      if (!feeds.has(key)) feeds.set(key, { id: `feed:${feeds.size}`, source: edge.source, owner: target.parentId, index: 0 });
    }
  }
  const feedsFor = (id: string) => [...feeds.values()].filter(feed => feed.owner === id)
    .sort((a, b) => a.source.localeCompare(b.source));
  const componentFor = new Map(components.flatMap((component, index) => component.map(id => [id, index] as const)));
  const parents = components.map(() => new Set<number>());
  for (const [source, targets] of adjacency) {
    for (const target of targets) {
      const from = componentFor.get(source)!;
      const to = componentFor.get(target)!;
      if (from !== to) parents[to].add(from);
    }
  }
  const depths = new Map<number, number>();
  const depth = (component: number): number => {
    if (!depths.has(component)) depths.set(component, Math.max(-1, ...[...parents[component]].map(depth)) + 1);
    return depths.get(component)!;
  };
  const ranks = new Map<string, number>();
  for (const node of nodes) ranks.set(node.id, depth(componentFor.get(node.id)!));
  const lastRank = Math.max(0, ...ranks.values());
  for (const node of nodes) {
    if (connected.has(node.id) && !adjacency.get(node.id)!.size) ranks.set(node.id, lastRank);
    if (!connected.has(node.id)) ranks.set(node.id, lastRank + 1);
    feedsFor(node.id).forEach((feed, index) => { feed.index = index; });
  }
  const width = Math.max(200, Math.floor(availableWidth));
  const padding = width < 600 ? 12 : 24;
  const innerWidth = width - padding * 2;
  const gap = 24;
  const upstream = new Map(nodes.map(node => [node.id, new Set<string>()]));
  for (const [source, targets] of adjacency) for (const target of targets) upstream.get(target)!.add(source);
  const placementParents = new Map(nodes.map(node => {
    const dominant = [...node.containerGroups].filter(group => group.network !== unassigned)
      .sort((a, b) => b.containers.length - a.containers.length ||
        Number(b.network.id === node.network.id) - Number(a.network.id === node.network.id) ||
        a.network.id.localeCompare(b.network.id, undefined, { numeric: true }))[0];
    const anchor = dominant && nodes.filter(candidate => candidate.id !== node.id &&
      candidate.network.id === dominant.network.id && ranks.get(candidate.id)! < ranks.get(node.id)!)
      .sort((a, b) => Number(b.gateway) - Number(a.gateway) ||
        Number(upstream.get(node.id)!.has(b.id)) - Number(upstream.get(node.id)!.has(a.id)) || compare(a, b))[0];
    const parent = anchor?.id || [...upstream.get(node.id)!].sort((a, b) =>
      ranks.get(b)! - ranks.get(a)! || compare(nodeById.get(a)!, nodeById.get(b)!))[0];
    return [node.id, parent];
  }));
  const parentCenter = (id: string) => {
    if (nodeById.get(id)!.containers.length) {
      const anchor = nodeById.get(placementParents.get(id) || "");
      if (anchor) return anchor.x + anchor.width / 2;
    }
    const parents = [...upstream.get(id)!].map(parent => nodeById.get(parent)!);
    return parents.reduce((total, parent) => total + parent.x + parent.width / 2, 0) / (parents.length || 1);
  };
  const sizeCard = (device: TopologyDevice, cardWidth: number, list: boolean) => {
    device.width = cardWidth;
    const measured = measurements?.get(device.id);
    device.height = measured && Math.abs(measured.width - cardWidth) < 1 ? measured.height : 52;
    device.list = list;
  };
  const placeNode = (node: TopologyNode, x: number, y: number, nodeWidth: number, list: boolean) => {
    const incoming = feedsFor(node.id);
    const grouped = node.containers.length > 0;
    const columns = grouped ? Math.min(node.containerGroups.length,
      Math.max(1, Math.floor(nodeWidth / (172 + gap)))) : 1;
    const cardWidth = Math.min(220, (nodeWidth - (grouped ? 24 : 0) - (columns - 1) * gap) / columns);
    const renderedWidth = columns * cardWidth + (columns - 1) * gap + (grouped ? 24 : 0);
    const left = x + (nodeWidth - renderedWidth) / 2;
    Object.assign(node, { x: left, y, width: renderedWidth, list });
    sizeCard(node.header, grouped ? Math.min(220, renderedWidth - 24) : cardWidth, list);
    node.header.x = left + (grouped ? 12 : 0);
    node.header.y = y + (grouped ? 12 : 0);
    node.height = node.header.height;
    if (!grouped) return;
    let nextRow = node.header.y + node.header.height + 24 + incoming.length * 6;
    for (let offset = 0; offset < node.containerGroups.length; offset += columns) {
      const row = node.containerGroups.slice(offset, offset + columns);
      const bottoms = row.map((group, column) => {
        Object.assign(group, { x: left + 12 + column * (cardWidth + gap), y: nextRow, width: cardWidth });
        let nextCard = group.y + group.height + 8;
        for (const container of group.containers) {
          sizeCard(container, cardWidth, true);
          container.x = group.x;
          container.y = nextCard;
          nextCard += container.height + 8;
        }
        return nextCard - 8;
      });
      node.height = Math.max(...bottoms) - y + 12;
      nextRow = y + node.height + 12 + incoming.length * 6;
    }
  };
  let top = 24;
  for (const rank of [...new Set(ranks.values())].sort((a, b) => a - b)) {
    const layer = nodes.filter(node => ranks.get(node.id) === rank)
      .sort((a, b) => parentCenter(a.id) - parentCenter(b.id) || compare(a, b));
    const branches = layer.filter(node => adjacency.get(node.id)!.size);
    if (branches.length) {
      const columns = Math.min(branches.length, Math.max(1, Math.floor((innerWidth + gap) / (200 + gap))));
      const cellWidth = (innerWidth - (columns - 1) * gap) / columns;
      for (let offset = 0; offset < branches.length; offset += columns) {
        const row = branches.slice(offset, offset + columns);
        const itemWidth = Math.min(220, cellWidth);
        const left = (width - (row.length * cellWidth + (row.length - 1) * gap)) / 2;
        row.forEach((node, column) => placeNode(node, left + column * (cellWidth + gap) + (cellWidth - itemWidth) / 2, top, itemWidth, false));
        top += Math.max(...row.map(node => node.height)) + gap;
      }
    }
    const leafGroups = new Map<string, TopologyNode[]>();
    for (const node of layer.filter(item => !adjacency.get(item.id)!.size && !item.containers.length)) {
      const parent = placementParents.get(node.id) || "unlinked";
      if (!leafGroups.has(parent)) leafGroups.set(parent, []);
      leafGroups.get(parent)!.push(node);
    }
    const groups = [...leafGroups.values()];
    const columns = Math.min(groups.length, Math.max(1, Math.floor((innerWidth + gap) / (220 + gap))));
    if (columns) {
      const cellWidth = (innerWidth - (columns - 1) * gap) / columns;
      for (let offset = 0; offset < groups.length; offset += columns) {
        const row = groups.slice(offset, offset + columns);
        const rowWidth = row.length * cellWidth + (row.length - 1) * gap;
        const left = (width - rowWidth) / 2;
        const columnWidth = Math.min(520, cellWidth);
        const bottoms = row.map((items, column) => {
          let y = top;
          const x = left + column * (cellWidth + gap) + (cellWidth - columnWidth) / 2;
          const endpoints = items.sort(compare);
          const endpointColumns = Math.min(2, Math.max(1, endpoints.length),
            Math.max(1, Math.floor((columnWidth + gap) / (180 + gap))));
          const endpointWidth = (columnWidth - (endpointColumns - 1) * gap) / endpointColumns;
          for (let start = 0; start < endpoints.length; start += endpointColumns) {
            const endpointRow = endpoints.slice(start, start + endpointColumns);
            endpointRow.forEach((node, index) => placeNode(node, x + index * (endpointWidth + gap), y, endpointWidth, true));
            y += Math.max(...endpointRow.map(node => node.height)) + 12;
          }
          return y;
        });
        top = Math.max(...bottoms) + gap;
      }
    }
    const dockerNodes = layer.filter(node => !adjacency.get(node.id)!.size && node.containers.length);
    for (let offset = 0; offset < dockerNodes.length;) {
      const row: { node: TopologyNode; width: number }[] = [];
      let usedWidth = 0;
      while (offset < dockerNodes.length) {
        const node = dockerNodes[offset];
        const nodeWidth = Math.min(innerWidth, node.containerGroups.length * (220 + gap));
        if (row.length && usedWidth + gap + nodeWidth > innerWidth) break;
        usedWidth += (row.length ? gap : 0) + nodeWidth;
        row.push({ node, width: nodeWidth });
        offset++;
      }
      let nextX = padding;
      let remainingWidth = usedWidth;
      row.forEach(({ node, width: nodeWidth }, index) => {
        remainingWidth -= nodeWidth;
        const rightLimit = width - padding - nodeWidth - remainingWidth;
        const x = Math.max(nextX, Math.min(rightLimit, parentCenter(node.id) - nodeWidth / 2));
        placeNode(node, x, top, nodeWidth, true);
        nextX = x + nodeWidth + gap;
        if (index < row.length - 1) remainingWidth -= gap;
      });
      top += Math.max(...row.map(({ node }) => node.height)) + gap;
    }
    top += 64;
  }
  const height = top;
  const groupForDevice = new Map(nodes.flatMap(node => node.containerGroups.flatMap(group =>
    group.containers.map(container => [container.id, group] as const))));
  const connectionForEdge = new Map<string, TopologyConnection>();
  const groupedConnections = new Map<string, TopologyConnection>();
  for (const edge of edges) {
    const group = groupForDevice.get(edge.target);
    const id = group ? JSON.stringify(["group-link", edge.source, group.id]) : edge.id;
    if (!groupedConnections.has(id)) groupedConnections.set(id, {
      ...edge, id, groupId: group?.id, deviceIds: [edge.source],
    });
    const connection = groupedConnections.get(id)!;
    connection.deviceIds.push(edge.target);
    const parent = byId.get(normalize(edge.target))!.parentId;
    if (parent) connection.deviceIds.push(parent);
    connectionForEdge.set(edge.id, connection);
  }
  const connections = [...groupedConnections.values()];
  connections.forEach(connection => { connection.deviceIds = [...new Set(connection.deviceIds)]; });
  const sourceLanes = new Map([...new Set(connections.map(edge => edge.source))].sort().map((source, index) => [source, index % 8]));
  const endpoints = new Map<string, { start: Point; end: Point; prefix: Point[]; suffix: Point[] }>();
  for (const edge of connections) {
    const source = byId.get(normalize(edge.source))!;
    const sourceNode = nodeById.get(owner(source))!;
    const target = byId.get(normalize(edge.target))!;
    const targetNode = nodeById.get(owner(target))!;
    const targetCenter = target.parentId
      ? groupForDevice.get(target.id)!.x + groupForDevice.get(target.id)!.width / 2
      : target.x + target.width / 2;
    const targetSide = source.x + source.width / 2 > targetNode.x + targetNode.width / 2 ? 1 : -1;
    const sourceSide = sourceNode === targetNode
      ? targetSide
      : targetCenter > sourceNode.x + sourceNode.width / 2 ? 1 : -1;
    let prefix: Point[];
    if (sourceNode.containers.length) {
      const y = source.parentId ? sourceNode.header.y + sourceNode.header.height + 4 : source.y + source.height / 2;
      const sourceEdge = sourceSide === 1 ? source.x + source.width : source.x;
      const nodeEdge = sourceSide === 1 ? sourceNode.x + sourceNode.width : sourceNode.x;
      prefix = [{ x: sourceEdge, y: source.y + source.height / 2 }];
      if (source.parentId) prefix.push({ x: sourceEdge + sourceSide * 12, y: prefix[0].y }, { x: sourceEdge + sourceSide * 12, y });
      prefix.push({ x: nodeEdge + sourceSide * 12, y });
    } else {
      const x = source.x + source.width / 2;
      const bottom = source.y + source.height;
      const clearance = Math.min(88, ...nodes.filter(node => node.y >= bottom && x > node.x && x < node.x + node.width)
        .map(node => node.y - bottom));
      const lane = Math.min(sourceLanes.get(source.id)! * 5, Math.max(0, clearance / 2 - 12));
      prefix = [
        { x, y: bottom },
        { x, y: bottom + 12 + lane },
      ];
    }
    let suffix: Point[];
    if (target.parentId) {
      const feed = feeds.get(feedKey(source.id, target.parentId))!;
      const group = groupForDevice.get(target.id)!;
      const y = group.y - 12 - feed.index * 6;
      const x = group.x + group.width / 2;
      const nodeEdge = targetSide === 1 ? targetNode.x + targetNode.width : targetNode.x;
      suffix = [
        { x: nodeEdge + targetSide * 12, y },
        { x, y },
        { x, y: group.y },
      ];
    } else if (target.list) {
      const y = target.y + target.height / 2;
      const nodeEdge = targetSide === 1 ? targetNode.x + targetNode.width : targetNode.x;
      const targetEdge = targetSide === 1 ? target.x + target.width : target.x;
      suffix = [{ x: nodeEdge + targetSide * 12, y }, { x: targetEdge, y }];
    } else {
      suffix = [
        { x: target.x + target.width / 2, y: targetNode.y - 12 },
        { x: target.x + target.width / 2, y: target.y },
      ];
    }
    if (sourceNode === targetNode) {
      edge.sections = [[...prefix, ...suffix]];
    } else endpoints.set(edge.id, { start: prefix[prefix.length - 1], end: suffix[0], prefix, suffix });
  }
  const route = createRouter(nodes, [...endpoints.values()].flatMap(item => [item.start, item.end]), width, height);
  const trunks = new Map<string, Point[]>();
  for (const edge of connections) {
    const endpoint = endpoints.get(edge.id);
    if (endpoint) {
      const key = JSON.stringify([edge.source, endpoint.start, endpoint.end]);
      if (!trunks.has(key)) trunks.set(key, route(endpoint.start, endpoint.end, edge.source));
      edge.sections = [[...endpoint.prefix.slice(0, -1), ...trunks.get(key)!, ...endpoint.suffix.slice(1)]];
    }
    edge.path = edge.sections.map(roundedPath).join(" ");
  }
  for (const edge of edges) {
    const connection = connectionForEdge.get(edge.id)!;
    edge.sections = connection.sections;
    edge.path = connection.path;
  }
  const unlinked = nodes.filter(node => !connected.has(node.id));
  return {
    devices, nodes, edges, connections, networks, warnings,
    width, height,
    unlinkedCount: unlinked.reduce((count, node) => count + 1 + node.containers.length, 0),
    containerCount: devices.filter(device => device.parentId).length,
  };
}
