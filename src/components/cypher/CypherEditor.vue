<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount, watch } from "vue";
import {
  EditorView,
  hoverTooltip,
  keymap,
  lineNumbers,
} from "@codemirror/view";
import { linter, lintGutter } from "@codemirror/lint";
import { inject } from "vue";
import { languageKey } from "../../cypher/language";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import {
  StreamLanguage,
  syntaxTree,
  syntaxHighlighting,
  defaultHighlightStyle,
  bracketMatching,
} from "@codemirror/language";
import { cypher } from "@codemirror/legacy-modes/mode/cypher";
import {
  autocompletion,
  acceptCompletion,
  closeCompletion,
  startCompletion,
} from "@codemirror/autocomplete";
import type { Schema } from "../../cypher/schema";
const props = defineProps<{ schema: Schema }>();
const query = defineModel<string>({ required: true });
const emit = defineEmits<{ run: []; error: [message: string] }>();
const service = inject(languageKey)!;
let symbols: {
  variable: string;
  definitionPosition: number;
  types: string[];
  references: number[];
}[] = [];
let checked = "";
function symbolAt(pos: number, table: typeof symbols) {
  return table.find((s) =>
    s.references.some((p) => p <= pos && pos <= p + s.variable.length),
  );
}
async function jumpToDefinition(v: EditorView) {
  const { doc, selection } = v.state;
  const text = doc.toString();
  try {
    const table =
      checked === text
        ? symbols
        : (await service.run("check", text, props.schema)).symbols;
    if (
      !table ||
      !v.hasFocus ||
      doc !== v.state.doc ||
      !selection.eq(v.state.selection)
    )
      return;
    const s = symbolAt(selection.main.head, table);
    if (!s) return;
    v.dispatch({
      selection: {
        anchor: s.definitionPosition,
        head: s.definitionPosition + s.variable.length,
      },
      scrollIntoView: true,
    });
  } catch (error) {
    emit("error", String(error));
  }
}
async function format() {
  const text = query.value;
  try {
    const { formatted } = await service.run("format", text, props.schema);
    if (formatted && query.value === text) query.value = formatted;
  } catch (e) {
    emit("error", String(e));
  }
}
defineExpose({ format });
const root = ref<HTMLElement>();
let view: EditorView;
function run() {
  closeCompletion(view);
  emit("run");
  return true;
}
onMounted(() => {
  view = new EditorView({
    parent: root.value!,
    doc: query.value,
    extensions: [
      EditorView.contentAttributes.of({
        "aria-label": "Cypher",
        spellcheck: "false",
      }),
      lineNumbers(),
      lintGutter(),
      linter(
        async (v) => {
          const text = v.state.doc.toString();
          if (!text.trim() || !v.hasFocus) return [];
          try {
            const result = await service.run("check", text, props.schema);
            if (v.state.doc.toString() !== text) return [];
            symbols = result.symbols ?? [];
            checked = text;
            return (result.diagnostics ?? []).filter(
              (d) => d.from >= 0 && d.to >= d.from && d.to <= text.length,
            );
          } catch (e) {
            return [{ from: 0, to: 0, severity: "info", message: String(e) }];
          }
        },
        { delay: 650 },
      ),
      hoverTooltip((_, pos) => {
        const s = checked === query.value ? symbolAt(pos, symbols) : undefined;
        if (!s) return null;
        return {
          pos,
          create() {
            const dom = document.createElement("div");
            dom.style.padding = "6px";
            dom.textContent =
              s.variable + " · " + s.types.join(" | ") + " · F12 definition";
            return { dom };
          },
        };
      }),
      history(),
      StreamLanguage.define(cypher),
      syntaxHighlighting(defaultHighlightStyle),
      bracketMatching(),
      EditorView.lineWrapping,
      keymap.of([
        {
          key: "F12",
          run(v) {
            void jumpToDefinition(v);
            return true;
          },
        },
        {
          key: "Shift-Alt-f",
          run() {
            void format();
            return true;
          },
        },
        { key: "Ctrl-Enter", run },
        { key: "Cmd-Enter", run },
        { key: "Ctrl-Space", run: startCompletion },
        { key: "Tab", run: acceptCompletion },
        { key: "Escape", run: closeCompletion, stopPropagation: true },
        ...historyKeymap,
        ...defaultKeymap,
      ]),
      autocompletion({
        override: [
          (ctx) => {
            if (
              /string|comment/i.test(
                syntaxTree(ctx.state).resolveInner(ctx.pos, -1).name,
              )
            )
              return null;
            const word = ctx.matchBefore(/\w*/);
            if (!word) return null;
            const prefix = ctx.state.sliceDoc(0, word.from);
            if (!word.text && !ctx.explicit && !/[.:]$/.test(prefix))
              return null;
            return service
              .run("complete", ctx.state.doc.toString(), props.schema, ctx.pos)
              .then(({ from, options }) =>
                ctx.aborted || from === undefined || !options?.length
                  ? null
                  : { from, options },
              )
              .catch((error: unknown) => {
                if (!ctx.aborted) emit("error", String(error));
                return null;
              });
          },
        ],
      }),
      EditorView.updateListener.of((change) => {
        if (change.docChanged) query.value = change.state.doc.toString();
      }),
    ],
  });
});
watch(query, (text) => {
  if (view.state.doc.toString() !== text)
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: text },
      selection: { anchor: text.length },
    });
});
onBeforeUnmount(() => view.destroy());
</script>
<template><section class="cn-code" ref="root" /></template>
<style scoped>
.cn-code {
  min-width: 0;
  flex: 1;
  background: #f6f9fa;
  border: var(--line);
  border-radius: 6px;
  color: #153a46;
}
.cn-code :deep(.cm-editor) {
  min-height: 68px;
  font:
    14px/1.6 ui-monospace,
    monospace;
}
.cn-code :deep(.cm-editor.cm-focused) {
  outline: 2px solid #008477;
  border-radius: 6px;
}
.cn-code :deep(.cm-scroller) {
  max-height: 30vh;
  font: inherit;
}
.cn-code :deep(.cm-content) {
  padding: 10px 6px;
}
.cn-code :deep(.cm-gutters) {
  padding-left: 6px;
  border: none;
  background: #edf3f4;
  color: #607881;
}
.cn-code :deep(.cm-tooltip-autocomplete) {
  z-index: 20;
  background: white;
  border: var(--line);
  box-shadow: 0 6px 20px #152b3922;
}
.cn-code :deep(.cm-tooltip-autocomplete li[aria-selected]) {
  background: #007569;
  color: white;
}
</style>
