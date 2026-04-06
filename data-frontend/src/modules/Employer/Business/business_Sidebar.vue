<script setup>
import { toRefs } from 'vue'
const props = defineProps([
  'showBusinessSidebar',
  'pwdLogo',
  'businessName',
  'businessAvatar',
  'businessInitials',
  'businessEmail',
  'sidebarGroups',
  'activeSection',
  'activeSidebarGroup',
  'expandedSidebarGroups',
  'openSidebarGroup',
  'handleSidebarSectionClick',
  'setSidebarLinkRef',
  'getSidebarItemIcon',
  'isPremiumGuideTarget',
  'isLogoutSubmitting',
  'openLogoutConfirm',
  'openBusinessSubscriptionSection',
  'openBusinessProfileSection',
])
const {
  showBusinessSidebar,
  pwdLogo,
  businessName,
  businessAvatar,
  businessInitials,
  businessEmail,
  sidebarGroups,
  activeSection,
  activeSidebarGroup,
  expandedSidebarGroups,
  openSidebarGroup,
  handleSidebarSectionClick,
  setSidebarLinkRef,
  getSidebarItemIcon,
  isPremiumGuideTarget,
  isLogoutSubmitting,
  openLogoutConfirm,
  openBusinessSubscriptionSection,
  openBusinessProfileSection,
} = toRefs(props)
</script>

<template>
<aside v-if="showBusinessSidebar" class="business-sidebar" aria-label="Business sidebar">
      <div class="business-sidebar__brand-row">
        <div class="business-sidebar__brand">
          <span class="business-sidebar__brand-mark">
            <img :src="pwdLogo" alt="PWD logo" class="business-sidebar__logo" />
          </span>
          <span class="business-sidebar__brand-copy">
            <strong>{{ businessName }}</strong>
            <small>Business Workspace</small>
          </span>
        </div>
      </div>

      <div class="business-sidebar__section-label business-sidebar__section-label--headline">Workspace</div>

      <TransitionGroup name="business-sidebar-reveal" tag="nav" class="business-sidebar__nav" aria-label="Business sidebar">
        <button
          v-if="sidebarGroups.some((group) => group.id === 'dashboard' && group.items.some((item) => item.id === 'dashboard'))"
          key="dashboard-link"
          type="button"
          class="business-sidebar__link business-sidebar__link--group"
          :class="{ 'is-active': activeSection === 'dashboard' }"
          @click="handleSidebarSectionClick({ id: 'dashboard' })"
        >
          <span class="business-sidebar__link-main">
            <i class="bi bi-grid-1x2-fill" aria-hidden="true" />
            <span>Dashboard</span>
          </span>
        </button>

        <div
          v-for="group in sidebarGroups.filter((entry) => entry.id !== 'dashboard')"
          :key="group.id"
          class="business-sidebar__dropdown-group"
        >
          <button
            type="button"
            class="business-sidebar__link business-sidebar__link--group"
            :class="{ 'is-active-soft': activeSidebarGroup === group.id || group.items.some((item) => item.id === activeSection) }"
            :aria-expanded="expandedSidebarGroups.includes(group.id) ? 'true' : 'false'"
            @click="openSidebarGroup(group)"
          >
            <span class="business-sidebar__link-main">
              <i :class="group.icon" aria-hidden="true" />
              <span>{{ group.label }}</span>
            </span>
            <span class="business-sidebar__chevron" :class="{ 'is-open': expandedSidebarGroups.includes(group.id) }">
              <i class="bi bi-chevron-down" aria-hidden="true" />
            </span>
          </button>

          <Transition name="business-submenu-collapse">
            <div
              v-if="expandedSidebarGroups.includes(group.id)"
              class="business-sidebar__submenu"
              :aria-label="`${group.label} submenu`"
            >
              <button
                v-for="item in group.items"
                :key="item.id"
                :ref="(element) => setSidebarLinkRef(item.id, element)"
                type="button"
                class="business-sidebar__submenu-item"
                :class="{
                  'is-active': activeSection === item.id,
                  'business-guide-target': isPremiumGuideTarget('sidebar-new', item.id),
                }"
                @click="handleSidebarSectionClick(item)"
              >
                <span class="business-sidebar__link-main">
                  <i :class="getSidebarItemIcon(item.id)" aria-hidden="true" />
                  <span>{{ item.label }}</span>
                </span>
              </button>
            </div>
          </Transition>
        </div>
      </TransitionGroup>

      <div class="business-sidebar__spacer" />

      <div class="business-sidebar__secondary">
        <div class="business-sidebar__section-label">Quick Access</div>
        <div class="business-sidebar__secondary-links">
          <button type="button" class="business-sidebar__footer-link" :class="{ 'is-active': activeSection === 'subscriptions' }" @click="openBusinessSubscriptionSection">
            <span class="business-sidebar__link-main">
              <i class="bi bi-stars" aria-hidden="true" />
              <span>Subscriptions</span>
            </span>
          </button>
          <button type="button" class="business-sidebar__footer-link" :class="{ 'is-active': activeSection === 'profile' }" @click="openBusinessProfileSection">
            <span class="business-sidebar__link-main">
              <i class="bi bi-person-circle" aria-hidden="true" />
              <span>Edit Profile</span>
            </span>
          </button>
          <button type="button" class="business-sidebar__footer-link" :disabled="isLogoutSubmitting" @click="openLogoutConfirm">
            <span class="business-sidebar__link-main">
              <i class="bi bi-box-arrow-right" aria-hidden="true" />
              <span>{{ isLogoutSubmitting ? 'Logging Out...' : 'Log Out' }}</span>
            </span>
          </button>
        </div>
      </div>

      <section class="business-sidebar__profile" aria-label="Business profile">
        <div class="business-sidebar__profile-avatar">
          <img v-if="businessAvatar" :src="businessAvatar" alt="Business avatar" class="business-sidebar__profile-image" />
          <template v-else>{{ businessInitials }}</template>
        </div>
        <div class="business-sidebar__profile-meta">
          <strong>{{ businessName }}</strong>
          <span>{{ businessEmail }}</span>
        </div>
      </section>
    </aside>
</template>
