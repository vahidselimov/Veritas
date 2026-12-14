/** The four-step first-visit tour: corpus, question, citation, proof on the page. */

import type { MessageKey } from '@/lib/i18n/messages';

const SEEN_KEY = 'veritas.tour.seen';

/** All three panels sit side by side from this width, so every step has a target. */
export const TOUR_MEDIA = '(min-width: 1280px)';

export const shouldOfferTour = () =>
  window.matchMedia(TOUR_MEDIA).matches && !window.localStorage.getItem(SEEN_KEY);

/** Loads driver.js only when a tour actually runs. */
export async function startOnboardingTour(t: (key: MessageKey) => string): Promise<() => void> {
  const { driver } = await import('driver.js');
  const tour = driver({
    animate: false,
    showProgress: true,
    progressText: '{{current}} / {{total}}',
    overlayColor: '#09090B',
    overlayOpacity: 0.7,
    stagePadding: 2,
    stageRadius: 2,
    popoverClass: 'veritas-tour',
    nextBtnText: t('tour.next'),
    prevBtnText: t('tour.back'),
    doneBtnText: t('tour.done'),
    onDestroyed: () => window.localStorage.setItem(SEEN_KEY, '1'),
    steps: [
      {
        element: '[data-tour="sources"]',
        popover: {
          title: t('tour.documents_title'),
          description: t('tour.documents_text'),
          side: 'right',
        },
      },
      {
        element: '[data-tour="query"]',
        popover: {
          title: t('tour.ask_title'),
          description: t('tour.ask_text'),
          side: 'top',
        },
      },
      {
        element: '[data-tour="citations"]',
        popover: {
          title: t('tour.citations_title'),
          description: t('tour.citations_text'),
          side: 'right',
          onNextClick: () => {
            document.querySelector<HTMLElement>('[data-tour-citation]')?.click();
            tour.moveNext();
          },
        },
      },
      {
        element: '[data-tour="evidence"]',
        popover: {
          title: t('tour.proof_title'),
          description: t('tour.proof_text'),
          side: 'left',
        },
      },
    ],
  });
  tour.drive();
  return () => tour.destroy();
}
