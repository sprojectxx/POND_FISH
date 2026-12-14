'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { Check, ChevronDown } from './Icons';
import styles from '../fish/catalogue.module.css';

export default function FishFilter({ label, value, options, onChange }) {
  const id = useId();
  const trigger = useRef(null);
  const items = useRef([]);
  const [open, setOpen] = useState(false);
  const selected = Math.max(0, options.findIndex((option) => option.value === value));

  useEffect(() => {
    if (open) items.current[selected]?.focus();
  }, [open, selected]);

  function close(restoreFocus = false) {
    setOpen(false);
    if (restoreFocus) trigger.current?.focus();
  }

  function onOptionKey(event, index) {
    const destinations = { ArrowDown: Math.min(index + 1, options.length - 1), ArrowUp: Math.max(index - 1, 0), Home: 0, End: options.length - 1 };
    if (event.key === 'Escape') {
      event.preventDefault();
      close(true);
    } else if (Object.hasOwn(destinations, event.key)) {
      event.preventDefault();
      items.current[destinations[event.key]]?.focus();
    } else if (event.key === 'Tab') {
      close(true);
    }
  }

  return (
    <div className={styles.filterDropdown} onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) close();
    }}>
      <button ref={trigger} type="button" className={styles.filterTrigger}
        aria-label={label + ': ' + options[selected]?.label}
        aria-haspopup="listbox" aria-expanded={open} aria-controls={id}
        onClick={() => setOpen((previous) => !previous)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            setOpen(true);
          }
        }}>
        <span>{options[selected]?.label}</span><ChevronDown size={16} aria-hidden="true" />
      </button>
      <div id={id} role="listbox" aria-label={label} className={styles.filterMenu} hidden={!open}>
        {open && options.map((option, index) => (
          <button key={option.value} ref={(node) => { items.current[index] = node; }}
            type="button" role="option" tabIndex={-1} aria-selected={value === option.value}
            onKeyDown={(event) => onOptionKey(event, index)}
            onClick={() => { onChange(option.value); close(true); }}>
            <span>{option.label}</span>{value === option.value && <Check size={15} aria-hidden="true" />}
          </button>
        ))}
      </div>
    </div>
  );
}
