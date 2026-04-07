<script setup>
import { toRefs } from 'vue'

const props = defineProps([
  'pendingJobPostApprovals',
  'canEditBusinessModule',
  'canViewBusinessModule',
  'isPostedJobsLoading',
  'postedJobsSyncMessage',
  'resolvePostedJobStatusClass',
  'openPendingJobPostReview',
  'isJobPostApprovalPending',
  'approvePendingJobPost',
  'hasOwnerWorkspaceAccess',
])

const {
  pendingJobPostApprovals,
  canEditBusinessModule,
  canViewBusinessModule,
  isPostedJobsLoading,
  postedJobsSyncMessage,
  resolvePostedJobStatusClass,
  openPendingJobPostReview,
  isJobPostApprovalPending,
  approvePendingJobPost,
  hasOwnerWorkspaceAccess,
} = toRefs(props)
</script>

<template>
  <section class="business-job-post business-job-approval">
    <div class="business-job-post__lead">
      <div class="business-job-post__copy">
        <p class="business-job-post__eyebrow">Recruitment</p>
        <h2>Job Post Approval</h2>
        <p>Review pending job posts submitted by workspace users before they go live on the public job feed.</p>
        <div class="business-job-post__lead-meta">
          <span class="business-job-post__lead-chip">
            <i class="bi bi-hourglass-split" aria-hidden="true" />
            {{ pendingJobPostApprovals.length }} pending
          </span>
          <span class="business-job-post__lead-chip">
            <i class="bi bi-shield-check" aria-hidden="true" />
            {{ canEditBusinessModule('job-post-approval') ? 'Approval access' : 'View only' }}
          </span>
        </div>
      </div>
    </div>

    <article class="business-job-post__panel">
      <div class="business-job-post__panel-head">
        <div class="business-job-post__panel-title-wrap">
          <p class="business-job-post__tips-label">Pending Queue</p>
          <strong>Workspace-created job posts</strong>
        </div>
        <span class="business-job-post__panel-chip">{{ pendingJobPostApprovals.length }} waiting</span>
      </div>

      <div class="business-job-post__posted-list">
        <p v-if="isPostedJobsLoading" class="business-job-post__posted-empty">
          Loading pending job posts...
        </p>
        <p v-else-if="postedJobsSyncMessage" class="business-job-post__posted-empty">
          {{ postedJobsSyncMessage }}
        </p>
        <p v-else-if="!pendingJobPostApprovals.length" class="business-job-post__posted-empty">
          No pending job posts need approval right now.
        </p>
        <article
          v-for="job in pendingJobPostApprovals"
          v-else
          :key="`${job.id}-approval`"
          class="business-job-post__posted-row business-job-approval__row"
        >
          <div class="business-job-post__posted-main">
            <div class="business-job-post__posted-top">
              <div class="business-job-post__posted-heading">
                <strong>{{ job.title }}</strong>
                <span class="business-job-post__status" :class="resolvePostedJobStatusClass(job.status)">{{ job.status }}</span>
              </div>
            </div>
            <p class="business-job-approval__creator">
              Submitted by <strong>{{ job.creatorName }}</strong>
              <span>{{ job.creatorRoleLabel }}</span>
            </p>
            <small>{{ job.submitted }}</small>
          </div>

          <div class="business-job-post__posted-details">
            <div class="business-job-post__posted-detail">
              <span>Category</span>
              <strong>{{ job.category }}</strong>
            </div>
            <div class="business-job-post__posted-detail">
              <span>Location</span>
              <strong>{{ job.location }}</strong>
            </div>
            <div class="business-job-post__posted-detail">
              <span>Type</span>
              <strong>{{ job.workType }}</strong>
            </div>
            <div class="business-job-post__posted-detail">
              <span>Vacancies</span>
              <strong>{{ job.vacancies }}</strong>
            </div>
            <div class="business-job-post__posted-detail">
              <span>Salary</span>
              <strong>{{ job.salary }}</strong>
            </div>
          </div>

          <div class="business-job-approval__actions">
            <button
              v-if="canViewBusinessModule('job-posting')"
              type="button"
              class="business-job-post__button business-job-post__button--ghost"
              @click="openPendingJobPostReview(job.id)"
            >
              <i class="bi bi-eye" aria-hidden="true" />
              Review Details
            </button>
            <button
              type="button"
              class="business-job-post__button"
              :disabled="isJobPostApprovalPending(job.id) || !job.canApprove"
              @click="approvePendingJobPost(job.id)"
            >
              <i class="bi bi-check2-circle" aria-hidden="true" />
              {{ isJobPostApprovalPending(job.id) ? 'Publishing...' : 'Approve & Publish' }}
            </button>
          </div>

          <p v-if="job.isSelfSubmitted && !hasOwnerWorkspaceAccess" class="business-job-approval__note">
            Another approver or the business owner needs to publish job posts you submitted.
          </p>
        </article>
      </div>
    </article>
  </section>
</template>
