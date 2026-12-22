<template>
  <section>
    <v-alert v-if="error" type="error" variant="tonal" class="mb-3" :text="error">
      <template #append><v-btn variant="text" :disabled="loading" @click="refresh">Retry</v-btn></template>
    </v-alert>
    <v-alert v-if="graph.warnings.length" type="warning" variant="tonal" density="compact" class="mb-3">
      <details>
        <summary>{{ graph.warnings.length }} topology data {{ graph.warnings.length === 1 ? "issue" : "issues" }}</summary>
        <ul class="pl-4 mt-2"><li v-for="warning in graph.warnings" :key="warning">{{ warning }}</li></ul>
      </details>
    </v-alert>

    <div
      ref="page"
      class="topology-page"
      aria-label="Network topology"
    >
      <div ref="measurementRoot" class="topology-measurements" aria-hidden="true" inert>
        <TopologyDeviceCard v-for="device in measuringDevices" :key="device.id" :device="device" measuring />
      </div>
      <div v-if="loading && !updatedAt" class="map-message" role="status">Loading topology...</div>
      <div v-else-if="!graph.devices.length" class="map-message">{{ error ? "Unable to load topology." : "No devices found." }}</div>
      <div v-else class="map-canvas" :style="{ height: `${graph.height}px` }">
          <svg class="connection-layer" :width="graph.width" :height="graph.height" aria-hidden="true">
            <defs>
              <marker v-for="color in connectionColors" :id="`topology-arrow-${color.slice(1)}`" :key="color" viewBox="0 0 10 8" refX="10" refY="4" markerWidth="5" markerHeight="5" orient="auto" markerUnits="userSpaceOnUse">
                <path d="M 0 0 L 9 4 L 0 8" fill="none" :stroke="color" stroke-width="1.5" />
              </marker>
            </defs>
            <g v-for="(layer, index) in connectionLayers" :key="index" class="connection-group" :class="{ 'connection-muted': layer.muted, 'connection-highlighted': index === 1 }">
              <path
                v-for="edge in layer.edges"
                :key="edge.id"
                :d="edge.path"
                :stroke="edge.color"
                stroke-width="1.5"
                fill="none"
                stroke-linejoin="round"
                :marker-end="`url(#topology-arrow-${edge.color.slice(1)})`"
                class="connection-line"
              />
            </g>
          </svg>
          <v-sheet
            v-for="node in graph.nodes"
            :key="node.id"
            class="topology-node"
            :class="{ 'host-group': node.containers.length > 0 }"
            :style="{ left: `${node.x}px`, top: `${node.y}px`, width: `${node.width}px`, height: `${node.height}px` }"
            :data-host-id="node.id"
          >
            <TopologyDeviceCard :device="node.header" :style="devicePosition(node.header, node)" @focus="focusedId = $event" />
            <template v-if="node.containers.length">
              <div class="container-list">
                <div
                  v-for="group in node.containerGroups"
                  :key="group.id"
                  class="container-network-header"
                  :style="{ left: `${group.x - node.x}px`, top: `${group.y - node.y}px`, width: `${group.width}px`, height: `${group.height}px`, color: group.color }"
                  :data-container-group-id="group.id"
                  :title="`${group.network.name}: ${group.network.cidr || 'Network not assigned'}`"
                >{{ group.network.name === "Local network" || group.network.name === "Observed network" ? group.network.cidr || group.network.name : group.network.name }}</div>
                <TopologyDeviceCard v-for="container in node.containers" :key="container.id" :device="container" :style="devicePosition(container, node)" @focus="focusedId = $event" />
              </div>
            </template>
          </v-sheet>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef } from "vue";
import TopologyDeviceCard from "@/components/topology/TopologyDeviceCard.vue";
import { getLocalhosts } from "@/services/hosts";
import { getLocalNetworks, type LocalNetworkOption } from "@/services/settings";
import { buildTopology, type TopologyConnection, type TopologyDevice, type TopologyGraph, type TopologyHost, type TopologyMeasurement, type TopologyNode } from "@/utils/topology";
import { useNotificationStore } from "@/stores/notification";

const loading = ref(false);
const error = ref("");
const updatedAt = ref<Date | null>(null);
const focusedId = ref<string | null>(null);
const page = ref<HTMLElement | null>(null);
const measurementRoot = ref<HTMLElement | null>(null);
const measuringDevices = shallowRef<TopologyDevice[]>([]);
let observer: ResizeObserver | undefined;
let resizeTimer: ReturnType<typeof setTimeout> | undefined;
let layoutVersion = 0;
let cached: { hosts: TopologyHost[]; networks: LocalNetworkOption[] } | null = null;
const notifications = useNotificationStore();
const graph = shallowRef<TopologyGraph>({
  devices: [], nodes: [], edges: [], connections: [], networks: [], warnings: [],
  width: 0, height: 0, containerCount: 0, unlinkedCount: 0,
});
const connectionColors = computed(() => [...new Set(graph.value.connections.map(edge => edge.color))]);
// Composite dimmed paths together so overlapping trunks do not accumulate opacity.
const connectionLayers = computed(() => {
  const layers: { edges: TopologyConnection[]; muted: boolean }[] = [
    { edges: [], muted: focusedId.value !== null },
    { edges: [], muted: false },
  ];
  for (const edge of graph.value.connections) {
    const highlighted = focusedId.value && edge.deviceIds.includes(focusedId.value);
    layers[highlighted ? 1 : 0].edges.push(edge);
  }
  return layers;
});
const devicePosition = (device: TopologyDevice, node: TopologyNode) => ({
  left: `${device.x - node.x}px`, top: `${device.y - node.y}px`,
});

const pageWidth = () => page.value?.clientWidth || 1280;
const prepareLayout = async (hosts: TopologyHost[], networks: LocalNetworkOption[], width: number, version: number) => {
  const draft = await buildTopology(hosts, networks, width);
  if (version !== layoutVersion) return null;
  measuringDevices.value = draft.devices;
  await nextTick();
  if (version !== layoutVersion) return null;
  const measurements = new Map<string, TopologyMeasurement>();
  measurementRoot.value?.querySelectorAll<HTMLElement>("[data-device-id]").forEach(element => {
    const bounds = element.getBoundingClientRect();
    measurements.set(element.dataset.deviceId!, { width: bounds.width, height: bounds.height });
  });
  measuringDevices.value = [];
  return buildTopology(hosts, networks, width, measurements);
};
const resizeLayout = async () => {
  if (!cached || loading.value || graph.value.width === pageWidth()) return;
  const version = ++layoutVersion;
  try {
    const topology = await prepareLayout(cached.hosts, cached.networks, pageWidth(), version);
    if (version === layoutVersion && topology) graph.value = topology;
  } catch (cause) {
    console.error("Error resizing network topology:", cause);
    error.value = "Failed to resize the topology. Please refresh to retry.";
    notifications.showError(error.value);
  } finally {
    if (version === layoutVersion) measuringDevices.value = [];
  }
};

const refresh = async () => {
  if (loading.value) return;
  loading.value = true;
  error.value = "";
  const version = ++layoutVersion;
  try {
    const [{ data }, configuration] = await Promise.all([getLocalhosts(), getLocalNetworks()]);
    if (!Array.isArray(data)) throw new Error("Device inventory must be an array.");
    const topology = await prepareLayout(data, configuration, pageWidth(), version);
    if (version !== layoutVersion || !topology) return;
    cached = { hosts: data, networks: configuration };
    graph.value = topology;
    focusedId.value = null;
    updatedAt.value = new Date();
  } catch (cause) {
    console.error("Error loading network topology:", cause);
    error.value = `Failed to load network topology.${updatedAt.value ? " The previous snapshot is still shown." : " Please retry."}`;
    notifications.showError(error.value);
  } finally {
    loading.value = false;
    if (version === layoutVersion) {
      measuringDevices.value = [];
      void resizeLayout();
    }
  }
};
onMounted(() => {
  observer = new ResizeObserver(() => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(resizeLayout, 150);
  });
  if (page.value) observer.observe(page.value);
  void refresh();
});
onBeforeUnmount(() => {
  observer?.disconnect();
  clearTimeout(resizeTimer);
  layoutVersion++;
});
</script>

<style scoped>
.topology-page, .map-canvas {
  position: relative;
  width: 100%;
}

.connection-layer {
  position: absolute;
  z-index: 1;
  pointer-events: none;
}

.connection-group {
  opacity: .3;
}

.connection-highlighted {
  opacity: .6;
}

.topology-measurements {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: 0;
  overflow: hidden;
  visibility: hidden;
  pointer-events: none;
}

.connection-muted {
  opacity: .03;
}

.topology-node {
  position: absolute;
  background: transparent;
}

.host-group {
  outline: 1px solid #354052;
  border-radius: 10px;
  background: #101720;
}

.container-list {
  position: absolute;
  inset: 0;
}

.container-network-header {
  position: absolute;
  z-index: 2;
  padding: 0 8px;
  overflow: hidden;
  border-bottom: 1px solid #354052;
  white-space: nowrap;
  text-overflow: ellipsis;
  font-size: 12px;
  font-weight: 700;
  line-height: 28px;
}

.map-message {
  display: grid;
  place-items: center;
  min-height: 160px;
  color: #a4afbd;
}
</style>
