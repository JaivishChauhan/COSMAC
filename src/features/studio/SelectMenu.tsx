import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";
import {
  firstEnabledIndex,
  lastEnabledIndex,
  placeDropdown,
  stepEnabledIndex,
  type DropdownLayout,
  type SelectOption,
} from "./selectMenuHelpers";

export function SelectMenu({
  ariaLabel,
  className,
  disabled = false,
  id,
  onChange,
  options,
  value,
}: {
  ariaLabel: string;
  className?: string;
  disabled?: boolean;
  id?: string;
  onChange: (value: string) => void;
  options: readonly SelectOption[];
  value: string;
}) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [layout, setLayout] = useState<DropdownLayout | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const baseId = useId();
  const listId = `${baseId}-listbox`;
  const selectedIndex = options.findIndex((option) => option.value === value);
  const selected = selectedIndex >= 0 ? options[selectedIndex] : undefined;

  const closeMenu = (restoreFocus = false) => {
    setOpen(false);
    if (restoreFocus) triggerRef.current?.focus();
  };

  const openMenu = () => {
    if (disabled) return;
    const nextActive =
      selectedIndex >= 0 && !options[selectedIndex]?.disabled
        ? selectedIndex
        : firstEnabledIndex(options);
    setActiveIndex(nextActive);
    setLayout(null);
    setOpen(true);
  };

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      closeMenu();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeMenu(true);
    };
    const onScroll = (event: Event) => {
      if (menuRef.current?.contains(event.target as Node)) return;
      closeMenu();
    };
    const onResize = () => closeMenu();
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return;
    const trigger = triggerRef.current;
    const menu = menuRef.current;
    if (!trigger || !menu) return;
    const rect = trigger.getBoundingClientRect();
    const menuRect = menu.getBoundingClientRect();
    setLayout(
      placeDropdown({
        trigger: { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom },
        menuWidth: menuRect.width,
        menuHeight: menuRect.height,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
      }),
    );
  }, [open, options.length]);

  useEffect(() => {
    if (!open || !layout || activeIndex < 0) return;
    const menu = menuRef.current;
    const option = menu?.children[activeIndex];
    if (!(menu instanceof HTMLElement) || !(option instanceof HTMLElement)) return;
    const optTop = option.offsetTop;
    const optBot = optTop + option.offsetHeight;
    if (optTop < menu.scrollTop) {
      menu.scrollTop = optTop;
    } else if (optBot > menu.scrollTop + menu.clientHeight) {
      menu.scrollTop = optBot - menu.clientHeight;
    }
  }, [open, layout, activeIndex]);

  const selectOption = (option: SelectOption, index: number) => {
    if (option.disabled) return;
    if (option.value !== value) onChange(option.value);
    setActiveIndex(index);
    closeMenu(true);
  };

  const onTriggerKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (!open) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        openMenu();
      }
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((current) => stepEnabledIndex(options, current, 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((current) => stepEnabledIndex(options, current, -1));
    } else if (event.key === "Home") {
      event.preventDefault();
      setActiveIndex(firstEnabledIndex(options));
    } else if (event.key === "End") {
      event.preventDefault();
      setActiveIndex(lastEnabledIndex(options));
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      const option = options[activeIndex];
      if (option) selectOption(option, activeIndex);
    } else if (event.key === "Escape") {
      event.preventDefault();
      closeMenu(true);
    } else if (event.key === "Tab") {
      closeMenu();
    }
  };

  const list = open ? (
    <div
      ref={menuRef}
      id={listId}
      className="select-menu"
      data-lenis-prevent
      role="listbox"
      aria-label={ariaLabel}
      style={
        layout
          ? {
              left: layout.left,
              top: layout.top,
              minWidth: layout.minWidth,
              maxHeight: layout.maxHeight,
            }
          : { left: 0, top: 0, visibility: "hidden" }
      }
    >
      {options.map((option, index) => {
        const isSelected = option.value === value;
        return (
          <div
            key={option.value}
            id={`${listId}-option-${index}`}
            className={`select-option${index === activeIndex ? " is-active" : ""}`}
            role="option"
            aria-selected={isSelected}
            aria-disabled={option.disabled || undefined}
            onMouseEnter={() => {
              if (!option.disabled) setActiveIndex(index);
            }}
            onClick={() => selectOption(option, index)}
          >
            <span className="select-option-label">{option.label}</span>
            {isSelected && (
              <Check
                className="select-option-check"
                size={13}
                strokeWidth={2.2}
                aria-hidden="true"
              />
            )}
          </div>
        );
      })}
    </div>
  ) : null;

  const portalTarget =
    typeof document === "undefined"
      ? null
      : (triggerRef.current?.closest(".cs-runway") ?? document.body);

  return (
    <>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        role="combobox"
        className={`select-trigger${className ? ` ${className}` : ""}`}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={
          open && activeIndex >= 0 ? `${listId}-option-${activeIndex}` : undefined
        }
        disabled={disabled}
        onClick={() => (open ? closeMenu() : openMenu())}
        onKeyDown={onTriggerKeyDown}
      >
        <span className="select-trigger-label">{selected?.label ?? ""}</span>
        <ChevronDown
          className="select-trigger-chevron"
          size={13}
          strokeWidth={2}
          aria-hidden="true"
        />
      </button>
      {list && portalTarget ? createPortal(list, portalTarget) : null}
    </>
  );
}
