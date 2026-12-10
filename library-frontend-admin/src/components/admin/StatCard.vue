<script setup>
defineProps({
  label: { type: String, required: true },
  value: { type: [String, Number], default: '—' },
  icon: { type: String, default: 'bi-bar-chart' },
  description: { type: String, default: '' },
  tone: {
    type: String,
    default: 'primary',
    validator: (val) => ['primary', 'teal', 'emerald', 'amber', 'danger', 'indigo'].includes(val),
  },
  badge: { type: String, default: '' },
});
</script>

<template>
  <article
    class="surface-card stat-card"
    :class="`stat-card--${tone}`"
  >
    <div class="stat-copy">
      <div class="stat-top-row">
        <p class="stat-label">
          {{ label }}
        </p>
        <span
          v-if="badge"
          class="stat-badge"
        >{{ badge }}</span>
      </div>
      <strong class="stat-value">{{ value }}</strong>
      <span
        v-if="description"
        class="stat-description"
      >{{ description }}</span>
    </div>
    <span
      class="stat-icon"
      aria-hidden="true"
    ><i
      class="bi"
      :class="icon"
    /></span>
  </article>
</template>

<style scoped lang="scss">
.stat-card {
  position: relative;
  display: flex;
  min-height: 128px;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.85rem;
  padding: 1.05rem 1.1rem;
  border-top: 3px solid var(--stat-accent, #2563eb);
  transition: transform 0.15s ease, box-shadow 0.15s ease;
}

.stat-card:hover {
  transform: translateY(-2px);
  box-shadow: 0 8px 20px rgb(15 23 42 / 7%);
}

.stat-card--primary {
  --stat-accent: #2563eb;
  --stat-soft: #eff6ff;
  --stat-value-color: #1e3a8a;
}

.stat-card--teal {
  --stat-accent: #0d9488;
  --stat-soft: #f0fdfa;
  --stat-value-color: #115e59;
}

.stat-card--emerald {
  --stat-accent: #16a34a;
  --stat-soft: #f0fdf4;
  --stat-value-color: #166534;
}

.stat-card--amber {
  --stat-accent: #d97706;
  --stat-soft: #fffbeb;
  --stat-value-color: #92400e;
}

.stat-card--danger {
  --stat-accent: #dc2626;
  --stat-soft: #fef2f2;
  --stat-value-color: #991b1b;
}

.stat-card--indigo {
  --stat-accent: #4f46e5;
  --stat-soft: #eef2ff;
  --stat-value-color: #3730a3;
}

.stat-copy {
  display: grid;
  gap: 0.28rem;
  min-width: 0;
}

.stat-top-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.4rem;
}

.stat-label,
.stat-description {
  margin: 0;
  color: #64748b;
  font-size: 0.8rem;
}

.stat-badge {
  display: inline-flex;
  align-items: center;
  padding: 0.1rem 0.45rem;
  border-radius: 999px;
  background: var(--stat-soft);
  color: var(--stat-accent);
  font-size: 0.7rem;
  font-weight: 700;
}

.stat-value {
  color: var(--stat-value-color, #0f172a);
  font-size: 1.6rem;
  font-weight: 700;
  line-height: 1.25;
}

.stat-icon {
  display: grid;
  width: 42px;
  height: 42px;
  flex: 0 0 auto;
  place-items: center;
  border-radius: 10px;
  background: var(--stat-soft, #eff6ff);
  color: var(--stat-accent, #2563eb);
  font-size: 1.15rem;
}
</style>
