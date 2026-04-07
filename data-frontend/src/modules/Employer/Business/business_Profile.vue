<script setup>
import { toRefs } from 'vue'

const props = defineProps([
  'profileForm',
  'businessInitials',
  'businessName',
  'businessEmail',
  'businessCategory',
  'businessLocation',
  'businessContactPerson',
  'isProfileAvatarLoading',
  'isProfileAvatarReady',
  'setProfileAvatarInputElement',
  'handleProfileAvatarChange',
  'openProfileAvatarPicker',
  'removeProfileAvatar',
  'syncProfileFormFromAuthUser',
  'saveBusinessProfile',
])

const {
  profileForm,
  businessInitials,
  businessName,
  businessEmail,
  businessCategory,
  businessLocation,
  businessContactPerson,
  isProfileAvatarLoading,
  isProfileAvatarReady,
  setProfileAvatarInputElement,
  handleProfileAvatarChange,
  openProfileAvatarPicker,
  removeProfileAvatar,
  syncProfileFormFromAuthUser,
  saveBusinessProfile,
} = toRefs(props)
</script>

<template>
  <section class="business-profile">
    <div class="business-profile__header">
      <div>
        <h2>Business Profile</h2>
        <p>Manage the details shown for your business account and workspace identity.</p>
      </div>
      <div class="business-profile__badge">
        <i class="bi bi-buildings" aria-hidden="true" />
        <span>Business Account</span>
      </div>
    </div>

    <div class="business-profile__grid">
      <article class="business-profile__card">
        <h3>Company Information</h3>
        <div class="business-profile__avatar-section">
          <div class="business-profile__avatar-shell" :class="{ 'is-loading': isProfileAvatarLoading }">
            <img
              v-if="profileForm.avatar"
              :src="profileForm.avatar"
              alt="Business profile avatar"
              class="business-profile__avatar-image"
              :class="{ 'is-visible': isProfileAvatarReady || isProfileAvatarLoading }"
              loading="lazy"
              decoding="async"
            >
            <div v-if="isProfileAvatarLoading" class="business-profile__avatar-loader" aria-hidden="true" />
            <span v-else>{{ businessInitials }}</span>
          </div>
          <div class="business-profile__avatar-copy">
            <strong>Profile Photo</strong>
            <span>Upload your business image or logo to update the account avatar.</span>
          </div>
          <div class="business-profile__avatar-actions">
            <input
              :ref="setProfileAvatarInputElement"
              type="file"
              accept="image/png,image/jpeg,image/jpg,image/webp"
              class="business-profile__avatar-input"
              @change="handleProfileAvatarChange"
            >
            <button type="button" class="business-profile__secondary" :disabled="isProfileAvatarLoading" @click="openProfileAvatarPicker">
              {{ isProfileAvatarLoading ? 'Loading image...' : profileForm.avatar ? 'Change Photo' : 'Upload Photo' }}
            </button>
            <button
              v-if="profileForm.avatar"
              type="button"
              class="business-profile__secondary business-profile__secondary--danger"
              :disabled="isProfileAvatarLoading"
              @click="removeProfileAvatar"
            >
              Remove Photo
            </button>
          </div>
        </div>

        <div class="business-profile__form">
          <label class="business-profile__field">
            <span>Company Name</span>
            <input v-model="profileForm.companyName" type="text" placeholder="Enter company name" />
          </label>
          <label class="business-profile__field">
            <span>Business Email</span>
            <input v-model="profileForm.email" type="email" placeholder="Enter business email" />
          </label>
          <label class="business-profile__field">
            <span>Category</span>
            <input v-model="profileForm.category" type="text" placeholder="Enter business category" />
          </label>
          <label class="business-profile__field">
            <span>Location</span>
            <input v-model="profileForm.location" type="text" placeholder="Enter business location" />
          </label>
          <label class="business-profile__field business-profile__field--full">
            <span>Contact Person</span>
            <input v-model="profileForm.contactPerson" type="text" placeholder="Enter contact person name" />
          </label>
        </div>

        <div class="business-profile__actions">
          <button type="button" class="business-profile__secondary" @click="syncProfileFormFromAuthUser">Reset</button>
          <button type="button" class="business-profile__primary" @click="saveBusinessProfile">Save Changes</button>
        </div>
      </article>

      <aside class="business-profile__card business-profile__card--preview">
        <h3>Profile Preview</h3>
        <div class="business-profile__preview">
          <div class="business-profile__preview-avatar" :class="{ 'is-loading': isProfileAvatarLoading }">
            <img
              v-if="profileForm.avatar"
              :src="profileForm.avatar"
              alt="Business profile preview avatar"
              class="business-profile__preview-avatar-image"
              :class="{ 'is-visible': isProfileAvatarReady || isProfileAvatarLoading }"
              loading="lazy"
              decoding="async"
            >
            <template v-else>{{ businessInitials }}</template>
          </div>
          <strong>{{ profileForm.companyName || businessName }}</strong>
          <span>{{ profileForm.email || businessEmail }}</span>
        </div>
        <div class="business-profile__meta">
          <div class="business-profile__meta-row">
            <span>Category</span>
            <strong>{{ profileForm.category || businessCategory }}</strong>
          </div>
          <div class="business-profile__meta-row">
            <span>Location</span>
            <strong>{{ profileForm.location || businessLocation }}</strong>
          </div>
          <div class="business-profile__meta-row">
            <span>Contact Person</span>
            <strong>{{ profileForm.contactPerson || businessContactPerson || 'Not set' }}</strong>
          </div>
        </div>
      </aside>
    </div>
  </section>
</template>
