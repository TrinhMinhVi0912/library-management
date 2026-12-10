<script setup>
import { computed } from 'vue';

const currentDate = new Date();
const currentYear = currentDate.getFullYear();
const currentMonth = currentDate.getMonth() + 1;
const currentQuarter = Math.ceil(currentMonth / 3);

const props = defineProps({
  modelValue: {
    type: [String, Object],
    default: () => {
      const now = new Date();
      return {
        range: '30d',
        year: now.getFullYear(),
        month: now.getMonth() + 1,
        quarter: Math.ceil((now.getMonth() + 1) / 3),
      };
    },
  },
});

const emit = defineEmits(['update:modelValue']);

const normalized = computed(() => {
  if (typeof props.modelValue === 'string') {
    return { range: props.modelValue, year: currentYear, month: currentMonth, quarter: currentQuarter };
  }
  return {
    range: props.modelValue?.range || '30d',
    year: Number(props.modelValue?.year) || currentYear,
    month: Number(props.modelValue?.month) || currentMonth,
    quarter: Number(props.modelValue?.quarter) || currentQuarter,
  };
});

const rangeOptions = [
  { value: '7d', label: '7 ngày gần nhất' },
  { value: '30d', label: '30 ngày gần nhất' },
  { value: '12m', label: '12 tháng gần nhất' },
  { value: 'month', label: 'Theo tháng' },
  { value: 'quarter', label: 'Theo quý' },
  { value: 'year', label: 'Theo năm' },
];

const yearOptions = computed(() => {
  const years = [];
  for (let y = currentYear + 1; y >= Math.max(2022, currentYear - 5); y -= 1) {
    years.push(y);
  }
  return years;
});

const monthOptions = Array.from({ length: 12 }, (_v, idx) => ({
  value: idx + 1,
  label: `Tháng ${idx + 1}`,
}));

const quarterOptions = [
  { value: 1, label: 'Quý 1 (T1–T3)' },
  { value: 2, label: 'Quý 2 (T4–T6)' },
  { value: 3, label: 'Quý 3 (T7–T9)' },
  { value: 4, label: 'Quý 4 (T10–T12)' },
];

function updateFilter(patch) {
  emit('update:modelValue', { ...normalized.value, ...patch });
}
</script>

<template>
  <div
    class="date-range-picker"
    role="group"
    aria-label="Chọn kỳ thống kê"
  >
    <label class="date-range-label">
      <span class="visually-hidden">Chế độ thời gian</span>
      <select
        :value="normalized.range"
        class="form-select form-select-sm"
        aria-label="Chế độ thời gian"
        @change="updateFilter({ range: $event.target.value })"
      >
        <option
          v-for="option in rangeOptions"
          :key="option.value"
          :value="option.value"
        >
          {{ option.label }}
        </option>
      </select>
    </label>

    <select
      v-if="normalized.range === 'month'"
      :value="normalized.month"
      class="form-select form-select-sm period-sub-select"
      aria-label="Chọn tháng"
      @change="updateFilter({ month: Number($event.target.value) })"
    >
      <option
        v-for="item in monthOptions"
        :key="item.value"
        :value="item.value"
      >
        {{ item.label }}
      </option>
    </select>

    <select
      v-if="normalized.range === 'quarter'"
      :value="normalized.quarter"
      class="form-select form-select-sm period-sub-select"
      aria-label="Chọn quý"
      @change="updateFilter({ quarter: Number($event.target.value) })"
    >
      <option
        v-for="item in quarterOptions"
        :key="item.value"
        :value="item.value"
      >
        {{ item.label }}
      </option>
    </select>

    <select
      v-if="['month', 'quarter', 'year'].includes(normalized.range)"
      :value="normalized.year"
      class="form-select form-select-sm period-year-select"
      aria-label="Chọn năm"
      @change="updateFilter({ year: Number($event.target.value) })"
    >
      <option
        v-for="y in yearOptions"
        :key="y"
        :value="y"
      >
        Năm {{ y }}
      </option>
    </select>
  </div>
</template>

<style scoped lang="scss">
.date-range-picker {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.45rem;
}

.date-range-label {
  display: inline-flex;
  align-items: center;
  margin: 0;
}

select {
  width: auto;
  min-width: 140px;
}

.period-sub-select {
  min-width: 118px;
}

.period-year-select {
  min-width: 102px;
}
</style>
