/** Pages of known text, drawn by a browser and saved as pictures, the way a scanner would store them. */
import type { Browser } from '@playwright/test';
import type { Box } from './bbox-metrics';
import { buildScannedPdf } from './pdf-fixture';

export interface ScannedPage {
  name: string;
  pdf: Buffer;
  paragraphs: Array<{ text: string; truth: Box }>;
}

export const SCAN_TEXTS: Record<'en' | 'az' | 'ru', string[]> = {
  en: [
    'Page-locked host buffers cannot be swapped out by the operating system, so the GPU copies them directly over the bus.',
    'Operations in one stream run in order, while separate streams may overlap and finish in any order.',
    'The log is flushed to disk when the commit record arrives, which takes about 12 milliseconds on this machine.',
    'A reader first checks the index and then loads only the rows that match the question.',
  ],
  az: [
    'Kitabxanada saxlanılan əlyazmalar iyirminci əsrin əvvəllərində toplanmış və sonradan kataloqa salınmışdır.',
    'Ölçmə nəticələri göstərir ki, temperatur artdıqca materialın möhkəmliyi tədricən azalır.',
    'Hər bir nümunə üç dəfə yoxlanılmış, orta qiymət isə cədvəldə 45 faiz kimi göstərilmişdir.',
    'Müəlliflər gələcək işdə daha böyük şəhərlər üçün eyni üsulu tətbiq etməyi planlaşdırırlar.',
  ],
  ru: [
    'Рукописи, хранящиеся в библиотеке, были собраны в начале двадцатого века и позднее внесены в каталог.',
    'Результаты измерений показывают, что с ростом температуры прочность материала постепенно снижается.',
    'Каждый образец проверяли три раза, а среднее значение в таблице составило 45 процентов.',
    'В следующей работе авторы планируют применить этот же метод для более крупных городов.',
  ],
};

const PAGE = { width: 595, height: 842 };

/** "poor" is a crooked, grainy fax-like copy at half the resolution. */
const QUALITY = {
  clean: { dpi: 300, jpeg: 85, tilt: 0, noise: 0 },
  poor: { dpi: 150, jpeg: 45, tilt: 0.7, noise: 0.25 },
};

export async function scanPage(
  browser: Browser,
  language: keyof typeof SCAN_TEXTS,
  columns: 1 | 2,
  quality: keyof typeof QUALITY
): Promise<ScannedPage> {
  const { dpi, jpeg, tilt, noise } = QUALITY[quality];
  const context = await browser.newContext({ viewport: PAGE, deviceScaleFactor: dpi / 72 });
  try {
    const page = await context.newPage();
    const body = SCAN_TEXTS[language].map((text) => `<p>${text}</p>`).join('');
    await page.setContent(`<style>
        * { margin: 0 }
        body { width: ${PAGE.width}px; height: ${PAGE.height}px; background: #fff; overflow: hidden }
        main { padding: 60px 50px; columns: ${columns}; column-gap: 40px; font: 12px/1.4 Georgia, serif; transform: rotate(${tilt}deg) }
        p { margin-bottom: 48px; break-inside: avoid }
        svg { position: absolute; inset: 0; opacity: ${noise} }
      </style><main>${body}</main>
      <svg width="100%" height="100%"><filter id="n"><feTurbulence baseFrequency="0.8"/></filter><rect width="100%" height="100%" filter="url(#n)"/></svg>`);
    const boxes = await page.locator('p').evaluateAll((all) =>
      all.map((p) => {
        const range = document.createRange();
        range.selectNodeContents(p);
        const { x, y, width, height } = range.getBoundingClientRect();
        return { x, y, width, height };
      })
    );
    const picture = await page.screenshot({ type: 'jpeg', quality: jpeg });
    const pixels = { width: picture.readUInt16BE(sizeAt(picture) + 2), height: picture.readUInt16BE(sizeAt(picture)) };
    return {
      name: `${language}-${columns}col-${quality}`,
      pdf: buildScannedPdf(picture, pixels, PAGE),
      paragraphs: boxes.map((b, i) => ({
        text: SCAN_TEXTS[language][i],
        truth: { x: b.x / PAGE.width, y: b.y / PAGE.height, w: b.width / PAGE.width, h: b.height / PAGE.height },
      })),
    };
  } finally {
    await context.close();
  }
}

/** Where a JPEG states its height and width: inside the start-of-frame segment. */
function sizeAt(jpeg: Buffer): number {
  for (let at = 2; at < jpeg.length; at += 2 + jpeg.readUInt16BE(at + 2)) {
    if (jpeg[at + 1] === 0xc0 || jpeg[at + 1] === 0xc2) return at + 5;
  }
  throw new Error('The picture is not a JPEG');
}
