export type SelectOption = {
  value: string;
  label: string;
  disabled?: boolean;
};

export function firstEnabledIndex(options: readonly SelectOption[]): number {
  return options.findIndex((option) => !option.disabled);
}

export function lastEnabledIndex(options: readonly SelectOption[]): number {
  for (let index = options.length - 1; index >= 0; index -= 1) {
    if (!options[index]?.disabled) return index;
  }
  return -1;
}

export function stepEnabledIndex(
  options: readonly SelectOption[],
  current: number,
  step: 1 | -1,
): number {
  const total = options.length;
  if (total === 0) return -1;
  for (let offset = 1; offset <= total; offset += 1) {
    const index = (((current + step * offset) % total) + total) % total;
    if (!options[index]?.disabled) return index;
  }
  return -1;
}

export type DropdownPlacement = "up" | "down";

export type DropdownLayout = {
  left: number;
  top: number;
  minWidth: number;
  maxHeight: number;
  placement: DropdownPlacement;
};

export function placeDropdown({
  trigger,
  menuWidth,
  menuHeight,
  viewportWidth,
  viewportHeight,
  gap = 6,
  margin = 8,
  maxMenuHeight = 300,
}: {
  trigger: { left: number; right: number; top: number; bottom: number };
  menuWidth: number;
  menuHeight: number;
  viewportWidth: number;
  viewportHeight: number;
  gap?: number;
  margin?: number;
  maxMenuHeight?: number;
}): DropdownLayout {
  const spaceDown = viewportHeight - trigger.bottom - margin - gap;
  const spaceUp = trigger.top - margin - gap;
  const cap = Math.min(maxMenuHeight, Math.max(80, viewportHeight - margin * 2));
  const desiredHeight = Math.min(menuHeight, cap);
  const placement: DropdownPlacement =
    desiredHeight <= spaceDown
      ? "down"
      : desiredHeight <= spaceUp
        ? "up"
        : spaceDown >= spaceUp
          ? "down"
          : "up";
  const available = Math.max(48, placement === "down" ? spaceDown : spaceUp);
  const maxHeight = Math.max(48, Math.floor(Math.min(cap, available)));
  const renderedHeight = Math.min(menuHeight, maxHeight);
  const minWidth = Math.ceil(trigger.right - trigger.left);
  const width = Math.min(
    Math.max(menuWidth, minWidth),
    Math.max(minWidth, viewportWidth - margin * 2),
  );
  const left = Math.max(margin, Math.min(trigger.left, viewportWidth - margin - width));
  const top =
    placement === "down"
      ? trigger.bottom + gap
      : Math.max(margin, trigger.top - gap - renderedHeight);
  return {
    left: Math.round(left),
    top: Math.round(top),
    minWidth,
    maxHeight,
    placement,
  };
}
