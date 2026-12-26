"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";

export interface ConnectionOption {
  id: string;
  name: string;
  avatar_url?: string | null;
}

interface ThemedConnectionPickerProps {
  value: string;
  options: ConnectionOption[];
  onChange: (id: string) => void;
}

/**
 * Thematic upward-opening connection dropdown for BLXCKCHAT full UI.
 * Matches BLXCKCHAT Mini & BLXCKBOOK/NXT visual identity with Clerk/contact avatars.
 */
export function ThemedConnectionPicker({
  value,
  options,
  onChange,
}: ThemedConnectionPickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIdx, setActiveIdx] = useState(0);
  const [brokenAvatars, setBrokenAvatars] = useState<Record<string, boolean>>({});
  const rootRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const selected = useMemo(
    () => options.find((c) => c.id === value) ?? null,
    [options, value],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? options.filter((c) => c.name.toLowerCase().includes(q))
      : options;
    return [{ id: "", name: "No connection", avatar_url: null }, ...list];
  }, [options, query]);

  useEffect(() => {
    if (!open) {
      setQuery("");
      return;
    }
    setActiveIdx(0);
    if (options.length > 5) {
      requestAnimationFrame(() => searchRef.current?.focus());
    }
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open, options.length]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (!open) {
      if (
        e.key === "Enter" ||
        e.key === " " ||
        e.key === "ArrowUp" ||
        e.key === "ArrowDown"
      ) {
        e.preventDefault();
        setOpen(true);
      }
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIdx((i) => Math.min(i + 1, filtered.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIdx((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const pick = filtered[activeIdx];
      if (pick) {
        onChange(pick.id);
        setOpen(false);
      }
    }
  };

  const renderAvatar = (item: ConnectionOption) => {
    if (!item.id) {
      return (
        <span className="w-5 h-5 rounded-full border border-border/60 text-muted text-[10px] flex items-center justify-center shrink-0">
          —
        </span>
      );
    }
    const showImg = Boolean(item.avatar_url && !brokenAvatars[item.id]);
    if (showImg) {
      return (
        <img
          src={item.avatar_url!}
          alt={item.name}
          onError={() =>
            setBrokenAvatars((prev) => ({ ...prev, [item.id]: true }))
          }
          className="w-5 h-5 rounded-full object-cover border border-[#ec4899]/40 shrink-0"
        />
      );
    }
    return (
      <span className="w-5 h-5 rounded-full bg-[#ec4899]/20 text-[#ec4899] border border-[#ec4899]/30 text-[10px] font-bold flex items-center justify-center shrink-0">
        {item.name.slice(0, 2).toUpperCase()}
      </span>
    );
  };

  return (
    <div ref={rootRef} className="relative" onKeyDown={handleKeyDown}>
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label="Choose a connection"
        title="Choose a connection to ground this message in what you recorded about them"
        onClick={() => setOpen((v) => !v)}
        className={`w-full flex items-center justify-between gap-2 rounded-full border px-3 py-2 text-xs transition-colors focus:outline-none ${
          selected
            ? "border-[#ec4899]/60 bg-[#ec4899]/10 text-foreground"
            : "border-border bg-surface text-muted hover:text-foreground hover:border-[#ec4899]/40"
        }`}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          {selected && renderAvatar(selected)}
          <span className="truncate font-medium">
            {selected ? selected.name : "No connection"}
          </span>
        </span>
        <svg
          className={`w-3.5 h-3.5 shrink-0 text-[#ec4899] transition-transform duration-200 ${
            open ? "rotate-180" : ""
          }`}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="m18 15-6-6-6 6" />
        </svg>
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            role="listbox"
            aria-label="Connections"
            initial={{ opacity: 0, y: 6, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.96 }}
            transition={{ duration: 0.16, ease: [0.32, 0.72, 0, 1] }}
            className="absolute bottom-full left-0 mb-2 z-50 w-60 rounded-xl border border-[#ec4899]/40 bg-background/95 backdrop-blur-2xl shadow-2xl p-1.5"
          >
            {options.length > 5 && (
              <input
                ref={searchRef}
                type="text"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActiveIdx(0);
                }}
                placeholder="Filter connections…"
                className="mb-1.5 w-full rounded-lg border border-border/60 bg-surface px-2.5 py-1.5 text-xs text-foreground placeholder:text-muted focus:outline-none focus:border-[#ec4899]"
              />
            )}
            <div className="max-h-56 overflow-y-auto space-y-0.5 pr-0.5">
              {filtered.length === 0 ? (
                <p className="px-2.5 py-3 text-center text-[11px] text-muted">
                  No matching connections
                </p>
              ) : (
                filtered.map((item, idx) => {
                  const isSelected = item.id === value;
                  const isHighlighted = idx === activeIdx;
                  return (
                    <button
                      key={item.id || "__none__"}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      onMouseEnter={() => setActiveIdx(idx)}
                      onClick={() => {
                        onChange(item.id);
                        setOpen(false);
                      }}
                      className={`w-full flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors ${
                        isSelected
                          ? "bg-[#ec4899]/15 text-[#ec4899] font-medium"
                          : isHighlighted
                            ? "bg-surface text-foreground"
                            : "text-foreground/90 hover:bg-surface/70"
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        {renderAvatar(item)}
                        <span className="truncate">{item.name}</span>
                      </span>
                      {isSelected && (
                        <svg
                          className="w-3.5 h-3.5 shrink-0 text-[#ec4899]"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2.5"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                        >
                          <polyline points="20 6 9 17 4 12" />
                        </svg>
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
