'use client';

import React from 'react';
import type { CodeSuggestionItem } from '@/utils/codeEditorAssist';

interface CodeAutocompletePopupProps {
  items: CodeSuggestionItem[];
  selectedIndex: number;
  position: { top: number; left: number };
  onSelect: (item: CodeSuggestionItem) => void;
}

export default function CodeAutocompletePopup({
  items,
  selectedIndex,
  position,
  onSelect,
}: CodeAutocompletePopupProps) {
  if (!items || items.length === 0) return null;

  const badgeStyles: Record<CodeSuggestionItem['kind'], string> = {
    snippet: 'bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-500/30',
    builtin: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30',
    keyword: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
    identifier: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
  };

  const badgeLabel: Record<CodeSuggestionItem['kind'], string> = {
    snippet: 'SNP',
    builtin: 'FN',
    keyword: 'KW',
    identifier: 'VAR',
  };

  return (
    <div
      style={{ top: position.top, left: position.left }}
      className="absolute z-30 w-72 max-w-[90%] overflow-hidden rounded-md border border-slate-300 bg-white shadow-xl dark:border-white/15 dark:bg-neutral-900"
      role="listbox"
      aria-label="Gợi ý mã nguồn"
    >
      <div className="border-b border-slate-200 bg-slate-50 px-2.5 py-1 text-[10px] font-mono text-slate-500 flex items-center justify-between dark:border-white/10 dark:bg-white/5 dark:text-slate-400">
        <span>Gợi ý VS Code</span>
        <span>↑↓ chọn • Tab/Enter chèn</span>
      </div>
      <div className="max-h-52 overflow-y-auto py-1">
        {items.map((item, idx) => {
          const isSelected = idx === selectedIndex;
          return (
            <button
              key={`${item.label}-${idx}`}
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                onSelect(item);
              }}
              className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-left text-xs transition cursor-pointer ${
                isSelected
                  ? 'bg-slate-900 text-white dark:bg-brand dark:text-white'
                  : 'text-slate-800 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-white/10'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className={`shrink-0 rounded border px-1 py-0.2 font-mono text-[9px] font-bold ${
                    isSelected
                      ? 'border-white/30 bg-white/15 text-white'
                      : badgeStyles[item.kind]
                  }`}
                >
                  {badgeLabel[item.kind]}
                </span>
                <span className="truncate font-mono font-semibold">{item.label}</span>
              </div>
              {item.detail && (
                <span
                  className={`truncate text-[10px] max-w-[110px] ${
                    isSelected ? 'text-white/80' : 'text-slate-400'
                  }`}
                >
                  {item.detail}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
