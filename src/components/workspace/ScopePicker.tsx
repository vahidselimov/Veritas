'use client';

import React, { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { useT } from '@/lib/i18n';
import type { Folder } from '@/lib/library';
import type { DocumentSummaryDto } from '@/types/document';
import { BTN, BTN_PRIMARY, FIELD, Modal } from './ui';

export interface ScopeProps {
  documents: DocumentSummaryDto[];
  folders: Folder[];
  /** Documents the next question is limited to; empty means all of them. */
  scopeIds: string[];
  onScopeChange: (ids: string[]) => void;
  /** The document open on the page, offered as a one-press choice. */
  openDocumentId?: string | null;
}

const sameIds = (a: string[], b: string[]) => a.length === b.length && a.every((id) => b.includes(id));

export function useScopeLabel({ documents, folders, scopeIds }: Pick<ScopeProps, 'documents' | 'folders' | 'scopeIds'>): string {
  const t = useT();
  if (scopeIds.length === 0) return t('scope.all');
  const folder = folders.find((f) => f.documentIds.length > 0 && sameIds(f.documentIds, scopeIds));
  if (folder) return folder.name;
  if (scopeIds.length === 1) return documents.find((d) => d.id === scopeIds[0])?.name ?? t('scope.one');
  return t('scope.many', { n: scopeIds.length });
}

export const ScopePicker: React.FC<ScopeProps> = (props) => {
  const { documents, folders, scopeIds, onScopeChange, openDocumentId } = props;
  const t = useT();
  const label = useScopeLabel(props);
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState('');
  const shown = documents.filter((d) => d.name.toLowerCase().includes(filter.trim().toLowerCase()));
  const presets = [
    { key: 'all', label: t('scope.all'), ids: [] as string[] },
    ...(openDocumentId && documents.some((d) => d.id === openDocumentId)
      ? [{ key: 'this', label: t('scope.this_document'), ids: [openDocumentId] }]
      : []),
    ...folders.filter((f) => f.documentIds.length > 0).map((f) => ({ key: f.id, label: f.name, ids: f.documentIds })),
  ];

  return (
    <>
      <button
        type="button"
        data-testid="search-scope-toggle"
        data-tour="sources"
        title={t('scope.title')}
        onClick={() => setOpen(true)}
        className={`${BTN} bg-panelHover min-w-0 max-w-full sm:max-w-[260px] text-[14px]`}
      >
        <span className="truncate">{label}</span>
        <ChevronDown className="w-4 h-4 shrink-0" aria-hidden />
      </button>

      {open && (
        <Modal title={t('scope.title')} testId="scope-dialog" onClose={() => setOpen(false)}>
          <div className="flex flex-wrap gap-2">
            {presets.map((preset) => {
              const active = sameIds(preset.ids, scopeIds);
              return (
                <button
                  key={preset.key}
                  type="button"
                  data-testid={`scope-${preset.key}`}
                  aria-pressed={active}
                  onClick={() => onScopeChange(preset.ids)}
                  className={active ? BTN_PRIMARY : BTN}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
          {documents.length > 6 && (
            <input
              type="search"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              aria-label={t('library.search')}
              placeholder={t('library.search')}
              className={`${FIELD} shrink-0`}
            />
          )}
          <ul className="flex-1 min-h-0 overflow-y-auto border-y border-panelBorder">
            {shown.map((doc) => (
              <li key={doc.id} className="border-b border-panelBorder last:border-b-0">
                <label className="min-h-[46px] lg:min-h-[40px] py-2 flex items-center gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    data-testid={`doc-include-${doc.id}`}
                    checked={scopeIds.includes(doc.id)}
                    onChange={(e) =>
                      onScopeChange(e.target.checked ? [...scopeIds, doc.id] : scopeIds.filter((id) => id !== doc.id))
                    }
                    className="w-[18px] h-[18px] shrink-0 accent-zinc-200"
                  />
                  <span className="min-w-0 break-words">{doc.name}</span>
                </label>
              </li>
            ))}
          </ul>
          <button type="button" data-testid="scope-done" onClick={() => setOpen(false)} className={`${BTN_PRIMARY} shrink-0`}>
            {t('scope.done')}
          </button>
        </Modal>
      )}
    </>
  );
};
