// Where there are no widgets (the tests). Phones use drawn.ios.tsx and drawn.android.tsx.
// It has to be .tsx like them: the bundler looks for every .ts before any .tsx.
import type { WidgetFigures } from "@/lib/widgets";

export const drawn: { updateSnapshot: (figures: WidgetFigures) => void }[] = [];
