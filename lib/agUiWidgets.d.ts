import type { AgUiWidget, AgUiWidgetToolName } from '../src/types';

export declare const AG_UI_WIDGET_TOOL_NAMES: AgUiWidgetToolName[];
export declare const AG_UI_WIDGET_TOOL_SET: Set<string>;
export declare const GEMINI_AG_UI_FUNCTION_DECLARATIONS: Array<Record<string, unknown>>;

export declare function normalizeAgUiWidget(
  toolName: string,
  rawArgs: unknown,
  id?: string
): AgUiWidget | null;

export declare function createAgUiStreamParser(callbacks: {
  onText: (delta: string) => void;
  onWidget: (widget: AgUiWidget) => void;
}): {
  push: (chunk: string) => void;
  flush: () => void;
};
