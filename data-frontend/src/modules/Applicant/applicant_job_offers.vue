<script setup>
import { computed, ref, watch } from 'vue'

const props = defineProps({
  offers: {
    type: Array,
    default: () => [],
  },
  activeOfferActionId: {
    type: String,
    default: '',
  },
})

const emit = defineEmits(['confirm-offer', 'reject-offer'])

const expandedOfferIds = ref([])

const parseOfferTime = (record = {}) =>
  Math.max(
    Date.parse(String(record?.applicantRespondedAt || '') || '') || 0,
    Date.parse(String(record?.sentAt || '') || '') || 0,
    Date.parse(String(record?.updatedAt || '') || '') || 0,
    Date.parse(String(record?.createdAt || '') || '') || 0,
  )

const normalizeOfferStatus = (value) => String(value || 'sent').trim().toLowerCase() || 'sent'

const formatOfferStatus = (value) => {
  const normalizedValue = normalizeOfferStatus(value)
  if (normalizedValue === 'accepted') return 'Accepted'
  if (normalizedValue === 'rejected') return 'Rejected'
  return 'Awaiting Response'
}

const formatInterviewType = (value) =>
  String(value || 'initial').trim().toLowerCase() === 'final'
    ? 'Final Interview'
    : 'Initial Interview'

const formatOfferDate = (value, options = {}) => {
  const parsedValue = new Date(String(value || '').trim())
  if (Number.isNaN(parsedValue.getTime())) return 'Not set'

  return parsedValue.toLocaleString('en-US', {
    month: 'short',
    day: '2-digit',
    year: 'numeric',
    ...options,
  })
}

const normalizedOffers = computed(() =>
  (Array.isArray(props.offers) ? props.offers : [])
    .map((offer) => ({
      ...offer,
      id: String(offer?.id || offer?.applicationId || '').trim(),
      applicantResponseNote: String(offer?.applicantResponseNote || '').trim(),
      compensation: String(offer?.compensation || '').trim(),
      interviewType: String(offer?.interviewType || 'initial').trim(),
      jobTitle: String(offer?.jobTitle || 'Applied Role').trim() || 'Applied Role',
      offerLetter: String(offer?.offerLetter || '').trim(),
      offerStatus: normalizeOfferStatus(offer?.offerStatus),
      offerTitle: String(offer?.offerTitle || 'Job Offer').trim() || 'Job Offer',
      responseDeadline: String(offer?.responseDeadline || '').trim(),
      sentAt: String(offer?.sentAt || '').trim(),
      startDate: String(offer?.startDate || '').trim(),
      workspaceOwnerName: String(offer?.workspaceOwnerName || 'Business Workspace').trim() || 'Business Workspace',
    }))
    .filter((offer) => offer.id)
    .sort((left, right) => parseOfferTime(right) - parseOfferTime(left)),
)

const summaryCards = computed(() => {
  const offers = normalizedOffers.value
  return [
    {
      id: 'total',
      label: 'Total Offers',
      value: String(offers.length),
      tone: 'mint',
    },
    {
      id: 'pending',
      label: 'Awaiting Response',
      value: String(offers.filter((offer) => offer.offerStatus === 'sent').length),
      tone: 'amber',
    },
    {
      id: 'accepted',
      label: 'Accepted',
      value: String(offers.filter((offer) => offer.offerStatus === 'accepted').length),
      tone: 'sky',
    },
  ]
})

const toggleOfferDetails = (offerId) => {
  const normalizedOfferId = String(offerId || '').trim()
  if (!normalizedOfferId) return

  expandedOfferIds.value = expandedOfferIds.value.includes(normalizedOfferId)
    ? expandedOfferIds.value.filter((value) => value !== normalizedOfferId)
    : [...expandedOfferIds.value, normalizedOfferId]
}

const isOfferExpanded = (offerId) => expandedOfferIds.value.includes(String(offerId || '').trim())
const isActiveOfferAction = (offerId) => String(props.activeOfferActionId || '').trim() === String(offerId || '').trim()
const canRespondToOffer = (offer = {}) => normalizeOfferStatus(offer.offerStatus) === 'sent'
const submitConfirmOffer = (offer = {}) => {
  emit('confirm-offer', {
    offerId: String(offer?.id || '').trim(),
  })
}
const submitRejectOffer = (offer = {}) => {
  emit('reject-offer', {
    offerId: String(offer?.id || '').trim(),
  })
}

watch(normalizedOffers, (offers) => {
  const nextIds = offers.map((offer) => offer.id)
  const retainedIds = expandedOfferIds.value.filter((offerId) => nextIds.includes(offerId))

  if (!retainedIds.length && nextIds.length) {
    expandedOfferIds.value = [nextIds[0]]
    return
  }

  expandedOfferIds.value = retainedIds
}, { immediate: true })
</script>

<template>
  <section class="applicant-job-offers-page">
    <header class="applicant-job-offers-page__hero">
      <div class="applicant-job-offers-page__hero-copy">
        <span class="applicant-job-offers-page__eyebrow">Realtime Offers</span>
        <h2>Job Offers</h2>
        <p>
          Offers sent from the business workspace appear here automatically. Review the offer letter, compare the
          terms, and confirm or reject the offer directly from this page.
        </p>
      </div>

      <div class="applicant-job-offers-page__hero-panel">
        <strong>{{ normalizedOffers.length ? `${normalizedOffers.length} live offer${normalizedOffers.length === 1 ? '' : 's'}` : 'No live offers yet' }}</strong>
        <p>
          {{ normalizedOffers.length
            ? 'Your newest offer appears first, and any status update is reflected in real time.'
            : 'Once a business issues an offer after your interview, it will appear here and in your notification bell.' }}
        </p>
      </div>
    </header>

    <section class="applicant-job-offers-page__summary-grid">
      <article
        v-for="card in summaryCards"
        :key="card.id"
        class="applicant-job-offers-page__summary-card"
        :class="`applicant-job-offers-page__summary-card--${card.tone}`"
      >
        <span>{{ card.label }}</span>
        <strong>{{ card.value }}</strong>
      </article>
    </section>

    <section v-if="normalizedOffers.length" class="applicant-job-offers-page__list">
      <article
        v-for="offer in normalizedOffers"
        :key="offer.id"
        class="applicant-job-offers-page__card"
        :class="`applicant-job-offers-page__card--${offer.offerStatus}`"
      >
        <div class="applicant-job-offers-page__card-top">
          <div>
            <p class="applicant-job-offers-page__company">{{ offer.workspaceOwnerName }}</p>
            <h3>{{ offer.jobTitle }}</h3>
            <span class="applicant-job-offers-page__stage">
              Issued after {{ formatInterviewType(offer.interviewType) }}
            </span>
          </div>
          <span class="applicant-job-offers-page__status" :class="`is-${offer.offerStatus}`">
            {{ formatOfferStatus(offer.offerStatus) }}
          </span>
        </div>

        <div class="applicant-job-offers-page__meta-grid">
          <div>
            <span>Issued</span>
            <strong>{{ formatOfferDate(offer.sentAt, { hour: 'numeric', minute: '2-digit' }) }}</strong>
          </div>
          <div>
            <span>Compensation</span>
            <strong>{{ offer.compensation || 'To be discussed' }}</strong>
          </div>
          <div>
            <span>Start Date</span>
            <strong>{{ offer.startDate ? formatOfferDate(offer.startDate) : 'To be announced' }}</strong>
          </div>
          <div>
            <span>Reply By</span>
            <strong>{{ offer.responseDeadline ? formatOfferDate(offer.responseDeadline) : 'No deadline set' }}</strong>
          </div>
        </div>

        <div class="applicant-job-offers-page__actions">
          <button
            type="button"
            class="applicant-job-offers-page__action applicant-job-offers-page__action--secondary"
            @click="toggleOfferDetails(offer.id)"
          >
            {{ isOfferExpanded(offer.id) ? 'Hide Details' : 'View Details' }}
          </button>

          <button
            v-if="canRespondToOffer(offer)"
            type="button"
            class="applicant-job-offers-page__action applicant-job-offers-page__action--danger"
            :disabled="isActiveOfferAction(offer.id)"
            @click="submitRejectOffer(offer)"
          >
            {{ isActiveOfferAction(offer.id) ? 'Saving...' : 'Reject Offer' }}
          </button>

          <button
            v-if="canRespondToOffer(offer)"
            type="button"
            class="applicant-job-offers-page__action applicant-job-offers-page__action--primary"
            :disabled="isActiveOfferAction(offer.id)"
            @click="submitConfirmOffer(offer)"
          >
            {{ isActiveOfferAction(offer.id) ? 'Saving...' : 'Confirm Offer' }}
          </button>
        </div>

        <div v-if="isOfferExpanded(offer.id)" class="applicant-job-offers-page__details">
          <div class="applicant-job-offers-page__details-head">
            <strong>{{ offer.offerTitle }}</strong>
            <span>{{ formatOfferStatus(offer.offerStatus) }}</span>
          </div>

          <div class="applicant-job-offers-page__letter">
            {{ offer.offerLetter || 'No offer letter details were added by the business.' }}
          </div>

          <div
            v-if="offer.offerStatus === 'accepted' || offer.offerStatus === 'rejected'"
            class="applicant-job-offers-page__response-note"
            :class="`is-${offer.offerStatus}`"
          >
            <strong>{{ offer.offerStatus === 'accepted' ? 'Your response' : 'Offer declined' }}</strong>
            <span>
              {{ offer.offerStatus === 'accepted'
                ? `You confirmed this offer on ${formatOfferDate(offer.applicantRespondedAt, { hour: 'numeric', minute: '2-digit' })}.`
                : `You rejected this offer on ${formatOfferDate(offer.applicantRespondedAt, { hour: 'numeric', minute: '2-digit' })}.` }}
            </span>
            <span v-if="offer.applicantResponseNote">{{ offer.applicantResponseNote }}</span>
          </div>
        </div>
      </article>
    </section>

    <div v-else class="applicant-job-offers-page__empty applicant-dashboard-empty">
      <i class="bi bi-envelope-paper-heart" aria-hidden="true" />
      <h3>No job offers yet</h3>
      <p>When a business issues a job offer from its sidebar, it will appear here automatically.</p>
    </div>
  </section>
</template>

<style scoped>
.applicant-job-offers-page {
  display: grid;
  gap: 1.2rem;
  color: #1c2f25;
}

.applicant-job-offers-page__hero {
  display: grid;
  grid-template-columns: minmax(0, 1.45fr) minmax(260px, 0.95fr);
  gap: 1rem;
}

.applicant-job-offers-page__hero-copy,
.applicant-job-offers-page__hero-panel,
.applicant-job-offers-page__summary-card,
.applicant-job-offers-page__card {
  border: 1px solid rgba(118, 149, 128, 0.18);
  border-radius: 24px;
  background: #ffffff;
  box-shadow: 0 18px 40px rgba(45, 78, 60, 0.08);
}

.applicant-job-offers-page__hero-copy {
  padding: 1.7rem;
  background:
    radial-gradient(circle at top left, rgba(95, 157, 119, 0.18), transparent 36%),
    linear-gradient(160deg, #ffffff 0%, #f5faf7 100%);
}

.applicant-job-offers-page__eyebrow {
  display: inline-flex;
  align-items: center;
  padding: 0.32rem 0.72rem;
  border-radius: 999px;
  background: rgba(30, 112, 69, 0.08);
  color: #2c6a46;
  font-size: 0.74rem;
  font-weight: 800;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.applicant-job-offers-page__hero-copy h2,
.applicant-job-offers-page__hero-copy p,
.applicant-job-offers-page__hero-panel strong,
.applicant-job-offers-page__hero-panel p {
  margin: 0;
}

.applicant-job-offers-page__hero-copy h2 {
  margin-top: 0.8rem;
  font-size: clamp(1.9rem, 4vw, 2.5rem);
  line-height: 1.05;
}

.applicant-job-offers-page__hero-copy p,
.applicant-job-offers-page__hero-panel p {
  margin-top: 0.7rem;
  color: #607366;
  line-height: 1.6;
}

.applicant-job-offers-page__hero-panel {
  padding: 1.5rem;
  background: linear-gradient(135deg, #204d39 0%, #357459 58%, #99c4ac 100%);
  color: #f6fff9;
}

.applicant-job-offers-page__hero-panel strong {
  display: block;
  font-size: 1.45rem;
}

.applicant-job-offers-page__hero-panel p {
  color: rgba(246, 255, 249, 0.82);
}

.applicant-job-offers-page__summary-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 1rem;
}

.applicant-job-offers-page__summary-card {
  padding: 1.2rem 1.3rem;
}

.applicant-job-offers-page__summary-card span {
  display: block;
  color: #47614f;
  font-size: 0.82rem;
  font-weight: 800;
  letter-spacing: 0.05em;
  text-transform: uppercase;
}

.applicant-job-offers-page__summary-card strong {
  display: block;
  margin-top: 0.45rem;
  font-size: 2rem;
  line-height: 1;
}

.applicant-job-offers-page__summary-card--mint {
  background: linear-gradient(135deg, #eef8f1 0%, #dbf0e3 100%);
}

.applicant-job-offers-page__summary-card--amber {
  background: linear-gradient(135deg, #fff8eb 0%, #ffe7ba 100%);
}

.applicant-job-offers-page__summary-card--sky {
  background: linear-gradient(135deg, #eef6ff 0%, #d8eaff 100%);
}

.applicant-job-offers-page__list {
  display: grid;
  gap: 1rem;
}

.applicant-job-offers-page__card {
  position: relative;
  display: grid;
  gap: 1rem;
  padding: 1.35rem;
  overflow: hidden;
}

.applicant-job-offers-page__card::before {
  content: '';
  position: absolute;
  inset: 0 auto 0 0;
  width: 6px;
  border-radius: 999px;
  background: #d39b22;
}

.applicant-job-offers-page__card--accepted::before {
  background: #24935f;
}

.applicant-job-offers-page__card--rejected::before {
  background: #d14c43;
}

.applicant-job-offers-page__card-top {
  display: flex;
  justify-content: space-between;
  gap: 1rem;
  align-items: start;
}

.applicant-job-offers-page__company,
.applicant-job-offers-page__card h3,
.applicant-job-offers-page__stage {
  margin: 0;
}

.applicant-job-offers-page__company {
  color: #48715a;
  font-size: 0.86rem;
  font-weight: 800;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.applicant-job-offers-page__card h3 {
  margin-top: 0.25rem;
  font-size: 1.3rem;
  line-height: 1.15;
}

.applicant-job-offers-page__stage {
  display: inline-flex;
  margin-top: 0.55rem;
  color: #5f7469;
  font-size: 0.84rem;
  font-weight: 600;
}

.applicant-job-offers-page__status {
  display: inline-flex;
  align-items: center;
  padding: 0.45rem 0.75rem;
  border-radius: 999px;
  font-size: 0.76rem;
  font-weight: 800;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  white-space: nowrap;
}

.applicant-job-offers-page__status.is-sent {
  background: #fff3d7;
  color: #996700;
}

.applicant-job-offers-page__status.is-accepted {
  background: #dff4e9;
  color: #1d7349;
}

.applicant-job-offers-page__status.is-rejected {
  background: #fde5e3;
  color: #b23d36;
}

.applicant-job-offers-page__meta-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 0.8rem;
}

.applicant-job-offers-page__meta-grid div {
  display: grid;
  gap: 0.2rem;
  padding: 0.9rem 1rem;
  border-radius: 16px;
  background: #f7faf8;
  border: 1px solid rgba(131, 162, 141, 0.16);
}

.applicant-job-offers-page__meta-grid span {
  color: #6f8377;
  font-size: 0.77rem;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.applicant-job-offers-page__meta-grid strong {
  color: #21362b;
  font-size: 0.92rem;
  line-height: 1.45;
}

.applicant-job-offers-page__actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 0.75rem;
}

.applicant-job-offers-page__action {
  min-height: 2.9rem;
  padding: 0.8rem 1.2rem;
  border: 1px solid transparent;
  border-radius: 14px;
  font: inherit;
  font-weight: 800;
  cursor: pointer;
  transition: transform 0.18s ease, box-shadow 0.18s ease, border-color 0.18s ease, background-color 0.18s ease;
}

.applicant-job-offers-page__action:hover:not(:disabled) {
  transform: translateY(-1px);
}

.applicant-job-offers-page__action:disabled {
  cursor: wait;
  opacity: 0.7;
}

.applicant-job-offers-page__action--primary {
  background: linear-gradient(135deg, #1f7a4e 0%, #2e9c65 100%);
  color: #ffffff;
  box-shadow: 0 14px 24px rgba(46, 156, 101, 0.18);
}

.applicant-job-offers-page__action--secondary {
  border-color: rgba(111, 131, 119, 0.22);
  background: #ffffff;
  color: #234432;
}

.applicant-job-offers-page__action--danger {
  border-color: rgba(209, 76, 67, 0.2);
  background: #fff4f2;
  color: #b23d36;
}

.applicant-job-offers-page__details {
  display: grid;
  gap: 0.8rem;
  padding: 1rem;
  border-radius: 18px;
  background: #f8fbf9;
  border: 1px solid rgba(131, 162, 141, 0.16);
}

.applicant-job-offers-page__details-head {
  display: flex;
  justify-content: space-between;
  gap: 0.75rem;
  align-items: center;
}

.applicant-job-offers-page__details-head strong {
  color: #193127;
  font-size: 1rem;
}

.applicant-job-offers-page__details-head span {
  color: #5e7468;
  font-size: 0.8rem;
  font-weight: 700;
}

.applicant-job-offers-page__letter {
  color: #43584d;
  line-height: 1.7;
  white-space: pre-line;
}

.applicant-job-offers-page__response-note {
  display: grid;
  gap: 0.25rem;
  padding: 0.9rem 1rem;
  border-radius: 16px;
  font-size: 0.9rem;
}

.applicant-job-offers-page__response-note strong,
.applicant-job-offers-page__response-note span {
  margin: 0;
}

.applicant-job-offers-page__response-note.is-accepted {
  background: rgba(36, 147, 95, 0.08);
  color: #216544;
}

.applicant-job-offers-page__response-note.is-rejected {
  background: rgba(209, 76, 67, 0.08);
  color: #9e3a33;
}

.applicant-job-offers-page__empty {
  display: grid;
  justify-items: center;
  gap: 0.45rem;
  padding: 2rem 1.5rem;
  border: 1px dashed rgba(108, 136, 118, 0.24);
  border-radius: 24px;
  background: rgba(255, 255, 255, 0.82);
  text-align: center;
}

.applicant-job-offers-page__empty i {
  color: #2c7d53;
  font-size: 2rem;
}

.applicant-job-offers-page__empty h3,
.applicant-job-offers-page__empty p {
  margin: 0;
}

.applicant-job-offers-page__empty p {
  color: #607366;
  line-height: 1.6;
}

@media (max-width: 980px) {
  .applicant-job-offers-page__hero,
  .applicant-job-offers-page__summary-grid,
  .applicant-job-offers-page__meta-grid {
    grid-template-columns: 1fr;
  }
}

@media (max-width: 720px) {
  .applicant-job-offers-page__card-top,
  .applicant-job-offers-page__details-head,
  .applicant-job-offers-page__actions {
    flex-direction: column;
    align-items: stretch;
  }

  .applicant-job-offers-page__status {
    align-self: flex-start;
  }
}
</style>
