import { Check, ChevronDown } from 'lucide-react';
import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { Button } from './button';
import { Input } from './input';

interface ComboboxProps {
  id?: string;
  value: string;
  onValueChange: (value: string) => void;
  options: string[];
  ariaLabel: string;
  toggleAriaLabel: string;
  placeholder?: string;
  emptyText?: string;
  className?: string;
}

/** 可输入、可筛选的单选下拉框；不要求值必须来自选项，回车可确认当前输入。 */
function Combobox({
  id,
  value,
  onValueChange,
  options,
  ariaLabel,
  toggleAriaLabel,
  placeholder,
  emptyText,
  className,
}: ComboboxProps) {
  const listboxId = `${useId()}-listbox`;
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const selectAllOnMouseUp = useRef(false);
  const [open, setOpen] = useState(false);
  const [filtering, setFiltering] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);

  const query = value.trim().toLowerCase();
  const visibleOptions = filtering
    ? options.filter((option) => option.toLowerCase().includes(query))
    : options;
  const expanded = open && options.length > 0;
  const activeOption = activeIndex >= 0 ? visibleOptions[activeIndex] : undefined;

  useEffect(() => {
    if (!expanded || !activeOption) return;
    const node = listRef.current?.querySelector(`[data-index="${activeIndex}"]`);
    node?.scrollIntoView?.({ block: 'nearest' });
  }, [activeIndex, activeOption, expanded]);

  useEffect(() => {
    if (!expanded) return;
    function handlePointerDown(event: PointerEvent) {
      const target = event.target;
      if (target instanceof Node && rootRef.current?.contains(target)) return;
      setOpen(false);
      setFiltering(false);
      setActiveIndex(-1);
    }
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [expanded]);

  function close() {
    setOpen(false);
    setFiltering(false);
    setActiveIndex(-1);
  }

  function openUnfiltered() {
    if (options.length === 0) return;
    setFiltering(false);
    setActiveIndex(-1);
    setOpen(true);
  }

  function selectInput() {
    requestAnimationFrame(() => inputRef.current?.select());
  }

  function commit(option: string) {
    onValueChange(option);
    close();
    selectInput();
  }

  function commitTyped() {
    const trimmed = value.trim();
    if (trimmed !== value) onValueChange(trimmed);
    close();
    selectInput();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (visibleOptions.length === 0) {
        if (expanded) event.preventDefault();
        return;
      }
      event.preventDefault();
      if (!expanded) {
        setOpen(true);
        setFiltering(false);
        setActiveIndex(event.key === 'ArrowDown' ? 0 : options.length - 1);
        return;
      }
      setActiveIndex((current) => {
        if (event.key === 'ArrowDown') {
          return current < 0 ? 0 : (current + 1) % visibleOptions.length;
        }
        return current < 0
          ? visibleOptions.length - 1
          : (current - 1 + visibleOptions.length) % visibleOptions.length;
      });
      return;
    }

    if (event.key === 'Enter') {
      event.preventDefault();
      if (expanded && activeOption) {
        commit(activeOption);
      } else {
        commitTyped();
      }
      return;
    }

    if (event.key === 'Escape' && expanded) {
      event.preventDefault();
      close();
      return;
    }

    if (event.key === 'Tab') close();
  }

  return (
    <div ref={rootRef} className={cn('relative', className)}>
      <Input
        ref={inputRef}
        id={id}
        value={value}
        role="combobox"
        aria-label={ariaLabel}
        aria-autocomplete="list"
        aria-expanded={expanded}
        aria-controls={expanded && visibleOptions.length > 0 ? listboxId : undefined}
        aria-activedescendant={
          expanded && activeOption ? `${listboxId}-option-${activeIndex}` : undefined
        }
        placeholder={placeholder}
        autoComplete="off"
        spellCheck={false}
        className="pr-9"
        onChange={(event) => {
          onValueChange(event.target.value);
          setFiltering(true);
          setActiveIndex(-1);
          setOpen(true);
        }}
        onClick={() => {
          if (!expanded) {
            openUnfiltered();
            selectInput();
          }
        }}
        onFocus={(event) => {
          event.currentTarget.select();
          openUnfiltered();
        }}
        onPointerDown={(event) => {
          selectAllOnMouseUp.current = document.activeElement !== event.currentTarget;
        }}
        onMouseUp={(event) => {
          if (!selectAllOnMouseUp.current) return;
          selectAllOnMouseUp.current = false;
          event.preventDefault();
        }}
        onKeyDown={handleKeyDown}
      />
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        tabIndex={-1}
        aria-label={toggleAriaLabel}
        aria-expanded={expanded}
        className="absolute top-1/2 right-1.5 -translate-y-1/2 text-ink-faint"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          if (expanded) {
            close();
          } else {
            openUnfiltered();
            inputRef.current?.focus();
          }
        }}
      >
        <ChevronDown size={14} className={cn('transition-transform', expanded && 'rotate-180')} />
      </Button>

      {expanded && (
        <div className="absolute z-50 mt-1 max-h-56 w-full overflow-y-auto rounded-xl border border-line bg-surface p-1 text-ink shadow-[0_14px_36px_rgb(var(--ph-shadow-rgb)_/_18%)]">
          {visibleOptions.length > 0 ? (
            <div ref={listRef} id={listboxId} role="listbox" aria-label={ariaLabel}>
              {visibleOptions.map((option, index) => {
                const selected = option === value;
                return (
                  <Button
                    key={option}
                    id={`${listboxId}-option-${index}`}
                    data-index={index}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    tabIndex={-1}
                    variant="ghost"
                    size="sm"
                    className={cn(
                      'h-auto w-full justify-start gap-2 rounded-lg px-2 py-1.5 text-[13px] font-normal text-ink',
                      index === activeIndex ? 'bg-surface-soft' : 'hover:bg-surface-soft',
                    )}
                    onMouseDown={(event) => event.preventDefault()}
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={() => commit(option)}
                  >
                    <span className="min-w-0 flex-1 truncate">{option}</span>
                    {selected && <Check className="size-3.5 shrink-0 text-brand" />}
                  </Button>
                );
              })}
            </div>
          ) : (
            <p className="px-2 py-1.5 text-[12px] leading-relaxed text-ink-soft">{emptyText}</p>
          )}
        </div>
      )}
    </div>
  );
}

export { Combobox };
