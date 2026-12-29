<template>
  <Pop :width="width" placement="bottom-start" :quick="quick">
    <template #default="{ open }">
      <button class="btn sel" :class="{ on: open, sm }" type="button">
        <span class="ell">{{ current ? current.label : placeholder }}</span><Icon name="down" class="caret" :class="{ up: open }" />
      </button>
    </template>
    <template #content>
      <div v-for="o in opts" :key="String(o.value)" class="item" :class="{ on: o.value === modelValue }" data-close @click="$emit('update:modelValue', o.value); $emit('change', o.value)">
        <span class="grow ell">{{ o.label }}</span><Icon v-if="o.value === modelValue" name="check" style="width:15px;height:15px" />
      </div>
      <div v-if="!opts.length" class="faint" style="padding:10px 12px">暂无选项</div>
    </template>
  </Pop>
</template>

<script setup>
import { computed } from 'vue';
import Pop from './Pop.vue';
import Icon from './Icon.vue';

const props = defineProps({ modelValue: [String, Number, Boolean], options: { type: Array, default: () => [] }, placeholder: { type: String, default: '请选择' }, width: { type: [Number, String], default: 220 }, sm: Boolean, quick: Boolean });
defineEmits(['update:modelValue', 'change']);
const opts = computed(() => props.options.map((o) => (typeof o === 'object' ? o : { value: o, label: String(o) })));
const current = computed(() => opts.value.find((o) => o.value === props.modelValue));
</script>

<style scoped>
.sel { max-width: 100%; justify-content: space-between; min-width: 120px; }
.caret { width: 14px !important; height: 14px !important; opacity: 0.6; transition: transform var(--t) var(--spring) !important; }
.caret.up { transform: rotate(180deg) !important; }
</style>
