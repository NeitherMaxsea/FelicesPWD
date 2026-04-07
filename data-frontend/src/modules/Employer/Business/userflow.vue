<script setup>
const props = defineProps({
  flow: {
    type: Object,
    default: () => ({
      loginTypeLabel: 'Login Flow',
      loginDescription: '',
      accountName: '',
      accountEmail: '',
      roleBadge: '',
      workspaceName: '',
      workspaceEmail: '',
      workspaceOwnerId: '',
      currentUserId: '',
      matchedWorkspaceUserId: '',
      provisionedBy: '',
      decisionRule: '',
      flags: [],
    }),
  },
})
</script>

<template>
  <section class="userflow" aria-label="User login flow">
    <div class="userflow__hero">
      <div>
        <p class="userflow__eyebrow">User Flow</p>
        <h3>{{ flow.loginTypeLabel }}</h3>
        <p>{{ flow.loginDescription }}</p>
      </div>
      <span class="userflow__badge">{{ flow.roleBadge }}</span>
    </div>

    <div class="userflow__grid">
      <article class="userflow__card">
        <span>Displayed Account</span>
        <strong>{{ flow.accountName }}</strong>
        <small>{{ flow.accountEmail }}</small>
      </article>

      <article class="userflow__card">
        <span>Business Workspace</span>
        <strong>{{ flow.workspaceName }}</strong>
        <small>{{ flow.workspaceEmail }}</small>
      </article>

      <article class="userflow__card">
        <span>Provisioning</span>
        <strong>{{ flow.provisionedBy }}</strong>
        <small>{{ flow.decisionRule }}</small>
      </article>
    </div>

    <div class="userflow__steps">
      <article class="userflow__step">
        <span class="userflow__step-number">1</span>
        <div>
          <strong>Check team membership</strong>
          <p>If `workspace_member` is true, the login should be treated as a business employee or team account.</p>
        </div>
      </article>

      <article class="userflow__step">
        <span class="userflow__step-number">2</span>
        <div>
          <strong>Compare owner id</strong>
          <p>If `workspace_owner_id` is different from the logged-in user id, the account belongs to a business team member, not the main business owner.</p>
        </div>
      </article>

      <article class="userflow__step">
        <span class="userflow__step-number">3</span>
        <div>
          <strong>Apply display rules</strong>
          <p>Team accounts show the employee full name and assigned role, while the business workspace still keeps the owner or business identity.</p>
        </div>
      </article>
    </div>

    <div class="userflow__facts">
      <div class="userflow__fact">
        <span>Current User ID</span>
        <strong>{{ flow.currentUserId }}</strong>
      </div>
      <div class="userflow__fact">
        <span>Workspace Owner ID</span>
        <strong>{{ flow.workspaceOwnerId }}</strong>
      </div>
      <div class="userflow__fact">
        <span>Directory Match</span>
        <strong>{{ flow.matchedWorkspaceUserId }}</strong>
      </div>
    </div>

    <div class="userflow__flags">
      <div
        v-for="flag in flow.flags"
        :key="flag.label"
        class="userflow__flag"
        :class="{ 'is-active': flag.active }"
      >
        <span>{{ flag.label }}</span>
        <strong>{{ flag.value }}</strong>
      </div>
    </div>
  </section>
</template>

<style scoped>
.userflow {
  margin-top: 1.5rem;
  padding: 1.3rem;
  border: 1px solid rgba(209, 216, 226, 0.88);
  border-radius: 1.1rem;
  background:
    linear-gradient(180deg, rgba(255, 255, 255, 0.98), rgba(245, 248, 252, 0.98)),
    #fff;
  box-shadow: 0 18px 34px rgba(15, 23, 42, 0.06);
}

.userflow__hero {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 1rem;
}

.userflow__eyebrow {
  margin: 0 0 0.28rem;
  color: #3f7a67;
  font-size: 0.72rem;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.userflow__hero h3 {
  margin: 0;
  color: #1f2937;
  font-size: 1.12rem;
}

.userflow__hero p {
  margin: 0.45rem 0 0;
  max-width: 42rem;
  color: #5f6b7f;
  line-height: 1.55;
}

.userflow__badge {
  flex-shrink: 0;
  padding: 0.42rem 0.72rem;
  border-radius: 999px;
  background: rgba(44, 138, 98, 0.12);
  color: #246e51;
  font-size: 0.74rem;
  font-weight: 700;
}

.userflow__grid {
  margin-top: 1rem;
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 0.85rem;
}

.userflow__card,
.userflow__fact,
.userflow__flag {
  padding: 0.92rem 1rem;
  border-radius: 0.95rem;
  background: #ffffff;
  border: 1px solid rgba(219, 226, 235, 0.85);
}

.userflow__card span,
.userflow__fact span,
.userflow__flag span {
  display: block;
  color: #6d788e;
  font-size: 0.73rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.05em;
}

.userflow__card strong,
.userflow__fact strong,
.userflow__flag strong {
  display: block;
  margin-top: 0.35rem;
  color: #243246;
  font-size: 0.95rem;
}

.userflow__card small {
  display: block;
  margin-top: 0.28rem;
  color: #607086;
  line-height: 1.5;
}

.userflow__steps {
  margin-top: 1rem;
  display: grid;
  gap: 0.7rem;
}

.userflow__step {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 0.8rem;
  align-items: flex-start;
  padding: 0.95rem 1rem;
  border-radius: 0.95rem;
  background: rgba(248, 250, 252, 0.94);
  border: 1px solid rgba(219, 226, 235, 0.8);
}

.userflow__step-number {
  width: 1.9rem;
  height: 1.9rem;
  border-radius: 999px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: #2d6a4f;
  color: #fff;
  font-size: 0.82rem;
  font-weight: 700;
}

.userflow__step strong {
  display: block;
  color: #223046;
}

.userflow__step p {
  margin: 0.28rem 0 0;
  color: #5f6b7f;
  line-height: 1.5;
}

.userflow__facts,
.userflow__flags {
  margin-top: 1rem;
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 0.85rem;
}

.userflow__flag.is-active {
  border-color: rgba(44, 138, 98, 0.28);
  background: rgba(238, 248, 243, 0.96);
}

@media (max-width: 920px) {
  .userflow__grid,
  .userflow__facts,
  .userflow__flags {
    grid-template-columns: 1fr;
  }

  .userflow__hero {
    flex-direction: column;
  }
}
</style>
