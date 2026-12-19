// Where there are no widgets (the tests). Phones use drawn.ios.tsx and drawn.android.tsx.
import type { WidgetFigures } from "@/lib/widgets";

export const drawn: { updateSnapshot: (figures: WidgetFigures) => void }[] = [];
