// @vitest-environment happy-dom
import { act, createElement, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { useFieldArray, useForm, type UseFormReturn } from "react-hook-form";
import { afterEach, describe, expect, it } from "vitest";
import { createG2pItem } from "@/_schemas/__tests__/g2p-fixture";
import type { PageFormValues } from "@/app/features/page/model/page-form-schema";
import {
  applyPageFormSavedSpeech,
  createPageFormWatchSync,
} from "@/app/features/page/lib/page-form-sync";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function pageFormTts(id: string, text: string): PageFormValues["tts"][number] {
  return {
    id,
    provider: "voisona",
    text,
    readText: text,
    voiceName: "voice",
    padBeforeSec: 0,
    padAfterSec: 0,
    volume: 1,
    speech: {},
  };
}

function pageFormValues(tts: PageFormValues["tts"]): PageFormValues {
  return {
    id: "page-1",
    title: "Page 1",
    type: "main",
    meta: { tags: [] },
    padBeforeSec: 0,
    padAfterSec: 0,
    richText: "<p>Hello</p>",
    tts,
  };
}

type Rendered = {
  form: UseFormReturn<PageFormValues>;
  fieldKeys: string[];
  ttsMounts: number;
};

const cleanups: Array<() => void> = [];

afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup());
});

function renderTtsFieldArray(page: PageFormValues) {
  const rendered = {} as Rendered;
  rendered.ttsMounts = 0;

  function TtsRow() {
    useEffect(() => {
      rendered.ttsMounts += 1;
    }, []);
    return null;
  }

  function TtsFieldArray() {
    const form = useForm<PageFormValues>({ defaultValues: page });
    const { fields } = useFieldArray({ control: form.control, keyName: "fieldKey", name: "tts" });
    rendered.form = form;
    rendered.fieldKeys = fields.map((field) => field.fieldKey);
    return fields.map((field) => createElement(TtsRow, { key: field.fieldKey }));
  }

  const container = document.createElement("div");
  const root = createRoot(container);
  act(() => root.render(createElement(TtsFieldArray)));
  cleanups.push(() => act(() => root.unmount()));
  return rendered;
}

describe("page form saved speech with useFieldArray", () => {
  it("keeps every row fieldKey when saved g2p and avatars land on the form", () => {
    const page = pageFormValues([
      pageFormTts("tts-1", "One"),
      {
        ...pageFormTts("tts-2", "Two"),
        avatar: { eyes: "old" },
        avatarSource: { kind: "pending", key: "Two" },
      },
      pageFormTts("tts-3", "Three"),
    ]);
    const rendered = renderTtsFieldArray(page);
    const fieldKeysBefore = rendered.fieldKeys;
    const saved = pageFormValues([
      { ...pageFormTts("tts-1", "One"), speech: { g2p: createG2pItem("One") } },
      { ...pageFormTts("tts-2", "Two"), avatarSource: { kind: "auto", key: "Two" } },
      pageFormTts("tts-3", "Three"),
    ]);
    const upserts: PageFormValues[] = [];
    const sync = createPageFormWatchSync((_pageId, next) => {
      upserts.push(next);
    });
    const subscription = rendered.form.watch(() => {
      sync.sync("page-1", () => rendered.form.getValues());
    });
    cleanups.push(() => subscription.unsubscribe());

    act(() => {
      sync.applyWithoutSync(() => applyPageFormSavedSpeech(rendered.form, saved));
    });

    expect(rendered.fieldKeys).toEqual(fieldKeysBefore);
    expect(rendered.ttsMounts).toBe(3);
    expect(upserts).toEqual([]);
    const tts = rendered.form.getValues("tts");
    expect(tts[0]?.speech?.g2p).toEqual(createG2pItem("One"));
    expect(tts[1]?.avatar).toBeUndefined();
    expect(tts[1]?.avatarSource).toEqual({ kind: "auto", key: "Two" });
    expect(tts[2]).toEqual(page.tts[2]);
  });
});
