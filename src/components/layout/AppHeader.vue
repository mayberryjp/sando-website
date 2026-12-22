<template>
  <v-app-bar color="background-100" dark app elevation="1">

    <!-- Product logo + name (left); the whole block links to the dashboard -->
    <router-link
      :to="{ name: 'dashboard' }"
      class="product-branding d-flex align-center text-decoration-none ms-2 ms-lg-8"
    >
      <img src="/logo.png" alt="Product Logo" width="32" height="32" class="mr-3" />
      <span class="product-name text-subtitle-1 text-lg-h5">Sando サンド
        <!-- Leave room for the full navigation before showing the tagline. -->
        <span class="product-bar tagline">|</span>
        <span class="know-your-network tagline">Know Your Network</span>
      </span>
    </router-link>

    <v-spacer></v-spacer>

    <!-- Desktop navigation (full inline button row) -->
    <div v-if="desktopNavigation" class="d-flex align-center">
      <v-btn
        v-for="(item, index) in navItems"
        :key="index"
        :to="item.routeName ? { name: item.routeName } : undefined"
        :href="item.href"
        :target="item.href ? '_blank' : undefined"
        :rel="item.href ? 'noopener noreferrer' : undefined"
        variant="text"
        class="nav-button"
        :class="item.routeName === 'topology' ? 'mx-2' : 'mx-1'"
        rounded
        :color="item.routeName && $route.name === item.routeName ? 'rose' : ''"
      >
        <v-icon start>{{ item.icon }}</v-icon>
        {{ item.title }}
      </v-btn>

      <!-- GitHub Issues Link -->
      <v-btn
        :href="githubLink.href"
        target="_blank"
        rel="noopener noreferrer"
        variant="text"
        class="nav-button mx-1"
        rounded
      >
        <v-icon start>{{ githubLink.icon }}</v-icon>
        {{ githubLink.title }}
      </v-btn>

      <!-- Notification Bell Component -->
      <AppNotifications />

      <!-- Profile Dropdown Component -->
      <AppProfileMenu />
    </div>

    <!-- Mobile / tablet navigation (bell + profile + hamburger) -->
    <div v-else class="d-flex align-center">
      <!-- Notification Bell Component -->
      <AppNotifications />

      <!-- Profile Dropdown Component -->
      <AppProfileMenu />

      <!-- Hamburger toggle (drawer is rendered in AppLayout) -->
      <v-app-bar-nav-icon
        aria-label="Open navigation menu"
        @click="ui.toggleNavDrawer()"
      ></v-app-bar-nav-icon>
    </div>
  </v-app-bar>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { useDisplay } from "vuetify";
import AppNotifications from '@/components/layout/AppNotifications.vue';
import AppProfileMenu from '@/components/layout/AppProfileMenu.vue';
import { navItems, githubLink } from "@/constants/navigation";
import { useUiStore } from "@/stores/ui";

const { width } = useDisplay();
const desktopNavigation = computed(() => width.value >= 1440);

// Drawer open state lives in the UI store; the drawer itself renders in AppLayout.
const ui = useUiStore();
</script>

<style scoped>
.v-app-bar {
  border-bottom: 0px !important;
  box-shadow: none !important;
}

.product-branding {
  margin-top: 5px;
  height: 48px;
}

.nav-button {
  text-transform: capitalize;
  color: #b1b8c0;
  font-size: 14px !important;
  font-weight: 400;
  letter-spacing: 0em !important;
}

/* Branding colour/weight only — size comes from Vuetify text utilities */
.know-your-network {
  color: #9E394F;
  font-weight: 700;
  text-align: start;
  line-height: 1.4;
  letter-spacing: 0.05em !important;
}

.product-bar {
  color: #9E394F;
  font-weight: 700;
  text-align: start;
  line-height: 1.4;
  margin-right: 8px;
  letter-spacing: 0.05em !important;
}

.product-name {
  color: #cf8e13;
  font-weight: 700;
  text-align: start;
  line-height: 1.4;
  letter-spacing: 0.05em !important;
  white-space: nowrap; /* never wrap the branding onto a second line */
}

.tagline {
  display: none;
}

@media (min-width: 1900px) {
  .tagline {
    display: inline;
  }

  .nav-button {
    font-size: 16px !important;
  }
}

</style>
