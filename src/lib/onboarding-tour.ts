/** The four-step first-visit tour: corpus, question, citation, proof on the page. */

const SEEN_KEY = 'veritas.tour.seen';

/** All three panels sit side by side from this width, so every step has a target. */
export const TOUR_MEDIA = '(min-width: 1280px)';

export const shouldOfferTour = () =>
  window.matchMedia(TOUR_MEDIA).matches && !window.localStorage.getItem(SEEN_KEY);

/** Loads driver.js only when a tour actually runs. */
export async function startOnboardingTour(): Promise<() => void> {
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
    nextBtnText: 'Next',
    prevBtnText: 'Back',
    doneBtnText: 'Done',
    onDestroyed: () => window.localStorage.setItem(SEEN_KEY, '1'),
    steps: [
      {
        element: '[data-tour="sources"]',
        popover: {
          title: 'Your documents',
          description: 'Upload PDFs here. Tick some of them to search only those.',
          side: 'right',
        },
      },
      {
        element: '[data-tour="query"]',
        popover: {
          title: 'Ask a question',
          description: 'The search matches both wording and similarity, then keeps the best passages.',
          side: 'top',
        },
      },
      {
        element: '[data-tour="citations"]',
        popover: {
          title: 'Numbered citations',
          description: 'Each number points to one passage. Press Next to follow [1].',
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
          title: 'Proof on the page',
          description: 'The reticle locks onto the exact place in the document, so you can check the claim.',
          side: 'left',
        },
      },
    ],
  });
  tour.drive();
  return () => tour.destroy();
}
