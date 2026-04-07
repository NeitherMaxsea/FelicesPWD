<script setup>
import BusinessSubscirptionPayment from '@/modules/Employer/Business/business_SubscirptionPayment.vue'
</script>

<template>
  <BusinessSubscirptionPayment>
    <template #main>
      <slot name="main" />
    </template>
    <template #summary>
      <slot name="summary" />
    </template>
  </BusinessSubscirptionPayment>
</template>
