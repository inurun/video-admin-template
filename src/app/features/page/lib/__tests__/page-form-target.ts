import type { PageFormValues } from "@/app/features/page/model/page-form-schema";
import type { PageFormSpeechTarget } from "@/app/features/page/lib/page-form-sync";

/** In-memory `applyPageFormSavedSpeech` target; `onSet` runs after each row field set, like RHF watch. */
export function createPageFormTarget(page: PageFormValues, onSet?: () => void) {
  let values = page;
  const form: PageFormSpeechTarget = {
    getValues: () => values,
    setValue: (name, next) => {
      const [, index, field] = name.split(".");
      values = {
        ...values,
        tts: values.tts.map((item, itemIndex) =>
          itemIndex === Number(index) ? { ...item, [field!]: next } : item,
        ),
      };
      onSet?.();
    },
  };
  return form;
}
