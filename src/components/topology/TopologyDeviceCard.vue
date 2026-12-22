<template>
  <v-card
    ref="card"
    :to="{ name: 'host', params: { ip_address: device.id } }"
    variant="flat"
    class="device-card"
    :class="{ 'device-endpoint': device.list }"
    :style="{ width: `${device.width}px` }"
    :aria-label="`${device.name}, IP ${device.host.ip_address || device.host.ip6_address || 'not assigned'}, MAC ${device.host.mac_address || 'not recorded'}`"
    :data-device-id="device.id"
    @mouseenter="$emit('focus', device.id)"
    @mouseleave="$emit('focus', null)"
    @focusin="$emit('focus', device.id)"
    @focusout="$emit('focus', null)"
  >
    <InlineSvg class="device-icon" :name="icon" :size="22" :color="threatColor" />
    <div class="device-info">
      <span class="device-name">{{ displayName }}</span>
      <span class="device-ip">{{ device.host.ip_address || device.host.ip6_address || device.host.mac_address || "No IP recorded" }}</span>
    </div>
    <v-tooltip v-if="!measuring" :activator="card || undefined" location="top" max-width="320" open-on-focus>
      <div>{{ device.name }}</div>
      <div>IP: {{ device.host.ip_address || device.host.ip6_address || "Not assigned" }}</div>
      <div>MAC: {{ device.host.mac_address || "Not recorded" }}</div>
      <div>{{ device.host.connected_interface_name || device.network.cidr || device.network.name }}</div>
    </v-tooltip>
  </v-card>
</template>

<script setup lang="ts">
import { computed, ref, type ComponentPublicInstance } from "vue";
import InlineSvg from "@/components/base/InlineSvg.vue";
import type { TopologyDevice } from "@/utils/topology";
import { getThreatScoreColor } from "@/utils/threatscore";

const props = defineProps<{ device: TopologyDevice; measuring?: boolean }>();
const card = ref<ComponentPublicInstance | null>(null);
defineEmits<{ focus: [id: string | null] }>();
const threatColor = computed(() => getThreatScoreColor(props.device.host.threat_score ?? 0));
const displayName = computed(() => {
  const characters = Array.from(props.device.name);
  return characters.length > 20 ? `${characters.slice(0, 20).join("")}\u2026` : props.device.name;
});
const icon = computed(() => {
  const name = props.device.host.icon || "DEFAULT";
  return name === "ROUTER" ? "FIREWALL" : name === "WINDOWS_SERVER" ? "SERVER" : name;
});
</script>

<style scoped>
.device-card {
  position: absolute;
  z-index: 2;
  display: grid;
  grid-template-columns: 22px minmax(0, 1fr);
  align-items: center;
  column-gap: 8px;
  min-height: 52px;
  padding: 7px 8px;
  border: 1px solid #354052;
  border-radius: 8px;
  background: #161e29;
  color: #f1f5f9;
}

.device-card:hover, .device-card:focus-visible {
  border-color: #657184;
}

.device-card:focus-visible {
  outline: 1px solid #718096;
  outline-offset: 2px;
}

.device-info {
  min-width: 0;
}

.device-name {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  font-weight: 700;
  line-height: 18px;
}

.device-ip {
  display: block;
  margin-top: 2px;
  overflow-wrap: anywhere;
  color: #a4b4c7;
  font: 11px/15px ui-monospace, Consolas, monospace;
}

</style>
