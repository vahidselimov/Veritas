'use client';

import React from 'react';
import dynamic from 'next/dynamic';
import { useLanguage, useT } from '@/lib/i18n';
import { formatDay } from '@/lib/format-day';
import { citedNumbers, groupByDay, type Conversation } from '@/lib/library';
import { answerHref, documentHref } from '@/lib/routes';
import type { DocumentSummaryDto } from '@/types/document';
import { SceneGate } from '../three/SceneGate';
import { AskForm } from './AskForm';
import type { ScopeProps } from './ScopePicker';
import { BTN, LINK, MARKED, PAGE, titleFromName } from './ui';
import { UploadAudience, UploadButton, UploadReport, type Uploader } from './Upload';

interface HomeViewProps {
  scope: ScopeProps;
  onAsk: (question: string) => void;
  uploader: Uploader;
  signedIn: boolean | undefined;
  conversations: Conversation[];
  documents: DocumentSummaryDto[] | null;
  onShowExample: () => void;
}

const HeroScene = dynamic(() => import('../three/HeroScene'), { ssr: false });

/** Shows what a cited passage looks like. The text is from a sample document, so it stays in its own language. */
const ExamplePage = () => {
  const t = useT();
  return (
    <figure lang="en" className="paper-sheet px-5 sm:px-7 pt-6 pb-7 font-editorial">
      <figcaption className="flex justify-between gap-4 pb-3 border-b border-[#D4D2CA] font-sans text-[13px] text-[#5B5A55]">
        <span className="min-w-0 break-words">field-notes-on-data-systems.pdf</span>
        <span className="shrink-0">{t('copy.page')} 1</span>
      </figcaption>
      <p className="mt-6 mb-5 text-[22px] leading-[1.15] font-medium">Field Notes on Data Systems</p>
      <p className="mb-1.5 text-[16px] font-medium">Multiversion Concurrency</p>
      <p className={`${MARKED} relative px-4 py-3.5 text-[15px] leading-[1.5]`}>
        Multiversion concurrency control keeps several versions of each row. Readers see the snapshot taken when their
        transaction began, so they never block writers and writers never block them.
        <span className="absolute -top-[12px] right-3 px-2 bg-accent font-sans text-[13px] leading-[22px] font-semibold" aria-hidden>
          1
        </span>
      </p>
      <p className="mt-6 mb-1.5 text-[16px] font-medium">Vacuum And Bloat</p>
      <p className="text-[15px] leading-[1.5] text-[#3F3E3A]">
        Vacuum reclaims the space held by dead row versions. When a long transaction stays open, those rows cannot be
        removed and the table keeps growing on disk.
      </p>
    </figure>
  );
};

export const HomeView: React.FC<HomeViewProps> = ({ scope, onAsk, uploader, signedIn, conversations, documents, onShowExample }) => {
  const t = useT();
  const { language } = useLanguage();
  const recent = groupByDay(conversations)
    .flatMap((day) => day.items.map((item) => ({ item, day })))
    .slice(0, 4);
  const newest = [...(documents ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 3);
  const steps = [
    [t('home.step_upload'), t('home.step_upload_text')],
    [t('home.step_ask'), t('home.step_ask_text')],
    [t('home.step_check'), t('home.step_check_text')],
  ];

  return (
    <>
      <section className={`${PAGE} pt-7 sm:pt-11 pb-9 sm:pb-12 flex flex-wrap items-center gap-8 lg:gap-12`}>
        <div className="min-w-0 flex-[1_1_520px] max-w-full flex flex-col gap-5">
          <h1 className="text-[clamp(26px,3vw,38px)] leading-[1.12] font-semibold tracking-[-0.02em] text-balance">{t('home.title')}</h1>
          <p className="max-w-[34em] text-[15px] sm:text-[16px] leading-[1.5] text-textSecondary">{t('home.subtitle')}</p>
          <AskForm large scope={scope} onAsk={onAsk} busy={false} placeholder={t('ask.placeholder')}>
            <UploadButton uploader={uploader} className={`${BTN} bg-panelHover text-[14px]`} />
          </AskForm>
          <UploadAudience signedIn={signedIn} />
          <UploadReport uploader={uploader} />
          <div data-testid="quick-prompts-bar" className="flex flex-wrap gap-2.5 text-[14px]">
            {[t('studio.prompt_summarize'), t('studio.prompt_compare'), t('studio.prompt_methods')].map((text, i) => (
              <button
                key={text}
                type="button"
                data-testid={`quick-prompt-${i}`}
                onClick={() => onAsk(text)}
                className={`${BTN} !border-panelBorder py-2 text-left text-zinc-300`}
              >
                {text}
              </button>
            ))}
          </div>
        </div>
        <div className="relative isolate min-w-0 flex-[1_1_360px]">
          <SceneGate scene={HeroScene} className="absolute -inset-6 -z-10" />
          <ExamplePage />
        </div>
      </section>

      <section className="bg-paper text-[#18181B]">
        <div className={`${PAGE} py-8 sm:py-11 flex flex-col gap-6`}>
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
            <h2 className="text-[21px] sm:text-[24px] leading-[1.15] font-semibold tracking-[-0.01em]">{t('home.check_title')}</h2>
            <button
              type="button"
              data-testid="show-example"
              onClick={onShowExample}
              className="min-h-[44px] lg:min-h-[36px] font-medium underline underline-offset-4"
            >
              {t('home.see_example')}
            </button>
          </div>
          <div className="grid md:grid-cols-3 gap-6 sm:gap-8">
            {steps.map(([title, text]) => (
              <div key={title} className="pt-3 border-t-2 border-[#18181B]">
                <h3 className="mb-2 text-[17px] font-semibold">{title}</h3>
                <p className="text-[#4A4944]">{text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {(recent.length > 0 || newest.length > 0) && (
        <section className={`${PAGE} py-8 sm:py-11 flex flex-wrap gap-x-12 gap-y-9`}>
          {recent.length > 0 && (
            <div data-testid="recent-questions" className="min-w-0 flex-[1_1_440px]">
              <div className="flex items-center justify-between gap-4">
                <h2 className="text-[18px] sm:text-[19px] leading-tight font-semibold">{t('home.continue')}</h2>
                <a href="#history" className={LINK}>{t('home.all')}</a>
              </div>
              <ul className="mt-3 border-t border-panelBorder">
                {recent.map(({ item, day }) => (
                  <li key={item.id} className="border-b border-panelBorder">
                    <a href={answerHref(item.id)} className="block px-3 py-2.5 hover:bg-panelHover">
                      <span className="block text-[16px] leading-[1.35] font-medium break-words">{item.turns[0].question}</span>
                      <span className="text-[14px] text-textSecondary">
                        {formatDay(day, language, t)}, {t('history.citations', { n: countCitations(item) })}
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {newest.length > 0 && (
            <div data-testid="recent-documents" className="min-w-0 flex-[1_1_440px]">
              <div className="flex items-center justify-between gap-4">
                <h2 className="text-[18px] sm:text-[19px] leading-tight font-semibold">{t('home.recent_documents')}</h2>
                <a href="#library" className={LINK}>{t('nav.library')}</a>
              </div>
              <ul className="mt-3 grid grid-cols-2 sm:grid-cols-3 gap-4">
                {newest.map((doc) => (
                  <li key={doc.id} className="min-w-0">
                    <a href={documentHref(doc.id)} className="block group">
                      <span className="block h-[104px] overflow-hidden bg-paper group-hover:bg-white text-[#18181B] px-3 py-3 font-editorial text-[16px] leading-[1.2] break-words">
                        {titleFromName(doc.name)}
                      </span>
                      <span className="block mt-2.5 text-[14px] leading-[1.35] break-words">{doc.name}</span>
                      <span className="text-[13px] text-textSecondary">
                        {t('library.pages', { n: doc.totalPages })}
                        {doc.isPrivate && `, ${t('library.only_you')}`}
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}
    </>
  );
};

export const countCitations = (c: Conversation) =>
  c.turns.reduce((sum, turn) => sum + citedNumbers(turn.answer, turn.sources.length).length, 0);
