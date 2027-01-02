<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { bind, readDraft, type Parameter } from "../../cypher/workbench";
import { collectionBytes } from "../../composables/useWorkbench";

const props = defineProps<{ workspace: string; query: string }>();
const params = defineModel<Parameter[]>({ required: true });
const name = ref("");
const saved = ref<string[]>([]);
const error = ref("");
const prefix = computed(
  () => "coordinode-browser/" + props.workspace + "/parameters/",
);
function update(action?: () => void) {
  error.value = "";
  try {
    action?.();
    const names = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(prefix.value))
        names.push(key.slice(prefix.value.length));
    }
    saved.value = names.sort();
  } catch (e) {
    error.value = String(e);
  }
}
watch(
  prefix,
  () => {
    saved.value = [];
    name.value = "";
    update();
  },
  { immediate: true },
);
function save() {
  update(() => {
    bind(params.value, props.query);
    const key = prefix.value + name.value;
    if (
      localStorage.getItem(key) !== null &&
      !confirm("Replace saved parameters?")
    )
      return;
    const data = JSON.stringify(params.value);
    if (new Blob([data]).size > collectionBytes)
      throw Error("Parameter set exceeds 1 MiB");
    localStorage.setItem(key, data);
  });
}
function load(key: string) {
  update(() => {
    const data = localStorage.getItem(prefix.value + key);
    if (!data) throw Error("Parameter set unavailable");
    const { parameters } = readDraft({
      name: key,
      query: props.query,
      parameters: JSON.parse(data),
    });
    // A saved set may supply only part of this query. Validate before
    // changing the form so an invalid value leaves every field intact.
    const values = new Map<string, Parameter>();
    for (const p of parameters) {
      if (values.has(p.key)) throw Error("Duplicate parameter $" + p.key);
      values.set(p.key, p);
    }
    const merged = params.value.map((p) => values.get(p.key) ?? p);
    bind(merged, props.query);
    params.value = merged;
    name.value = key;
  });
}
function remove(key: string) {
  if (confirm("Delete parameter set " + key + "?"))
    update(() => localStorage.removeItem(prefix.value + key));
}
</script>
<template>
  <details>
    <summary>Saved parameter sets ({{ saved.length }})</summary>
    <p>
      Save values on this device for other queries in this workspace. Exclude
      secrets. Loading fills matching fields without running the statement.
    </p>
    <div class="cn-lab-row">
      <input
        aria-label="Parameter set name"
        v-model.trim="name"
        placeholder="Set name"
      />
      <button :disabled="!name || !params.length" @click="save">
        Save as set
      </button>
    </div>
    <p v-if="error" role="alert">{{ error }}</p>
    <div v-for="key in saved" :key="key" class="cn-lab-row">
      <b>{{ key }}</b>
      <button @click="load(key)" :disabled="!params.length">Load values</button>
      <button @click="remove(key)">Delete set</button>
    </div>
  </details>
</template>
