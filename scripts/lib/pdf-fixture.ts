export interface PageFixtureSpec {
  contentStream: string;
  mediaBox: [number, number, number, number];
  cropBox?: [number, number, number, number];
  rotate?: number;
}

function escapePdfText(raw: string): string {
  return raw.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function estimateWordWidth(word: string, fontSize: number): number {
  let total = 0;
  for (const ch of word) {
    if ('il.,:;|! '.includes(ch)) total += fontSize * 0.34;
    else if (ch === 'M' || ch === 'W') total += fontSize * 0.88;
    else if (ch >= 'A' && ch <= 'Z') total += fontSize * 0.72;
    else if (ch >= '0' && ch <= '9') total += fontSize * 0.58;
    else total += fontSize * 0.54;
  }
  return total;
}

export function emitSentenceWords(sentence: string, startX: number, y: number, fontSize: number): string {
  let x = startX;
  return sentence
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => {
      const line = `BT /F1 ${fontSize} Tf 1 0 0 1 ${Math.round(x)} ${Math.round(y)} Tm (${escapePdfText(word)}) Tj ET`;
      x += estimateWordWidth(word, fontSize) + fontSize * 0.45;
      return line;
    })
    .join('\n');
}

export function emitWords(
  words: Array<{ text: string; x: number; y: number; fontSize?: number; matrix?: string }>
): string {
  return words
    .map(
      (w) =>
        `BT /F1 ${w.fontSize ?? 9} Tf ${w.matrix ?? '1 0 0 1'} ${w.x} ${w.y} Tm (${escapePdfText(w.text)}) Tj ET`
    )
    .join('\n');
}

export function buildPdfBuffer(pages: PageFixtureSpec[], includeToUnicodeLigatures = false): Buffer {
  const objects: string[] = [];
  const kids: string[] = [];
  let nextObjId = 3;
  const pageEntries: Array<{ pageId: number; contentId: number; spec: PageFixtureSpec }> = [];

  for (const spec of pages) {
    const pageId = nextObjId++;
    const contentId = nextObjId++;
    kids.push(`${pageId} 0 R`);
    pageEntries.push({ pageId, contentId, spec });
  }
  const fontId = nextObjId++;
  const toUnicodeId = includeToUnicodeLigatures ? nextObjId++ : null;

  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj');
  objects.push(`2 0 obj\n<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${pages.length} >>\nendobj`);

  for (const entry of pageEntries) {
    const { pageId, contentId, spec } = entry;
    const media = `[${spec.mediaBox.join(' ')}]`;
    const crop = spec.cropBox ? ` /CropBox [${spec.cropBox.join(' ')}]` : '';
    const rot = spec.rotate ? ` /Rotate ${spec.rotate}` : '';
    objects.push(
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox ${media}${crop}${rot} /Contents ${contentId} 0 R /Resources << /Font << /F1 ${fontId} 0 R >> >> >>\nendobj`
    );
    objects.push(
      `${contentId} 0 obj\n<< /Length ${Buffer.byteLength(spec.contentStream, 'utf8')} >>\nstream\n${spec.contentStream}\nendstream\nendobj`
    );
  }
  if (toUnicodeId !== null) {
    const cmap = [
      '/CIDInit /ProcSet findresource begin',
      '12 dict begin',
      'begincmap',
      '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
      '/CMapName /Adobe-Identity-UCS def',
      '/CMapType 2 def',
      '1 begincodespacerange',
      '<00> <FF>',
      'endcodespacerange',
      '5 beginbfchar',
      '<81> <FB01>',
      '<8D> <FB02>',
      '<8F> <FB03>',
      '<AD> <00AD>',
      '<A0> <00A0>',
      'endbfchar',
      '1 beginbfrange',
      '<20> <7E> <0020>',
      'endbfrange',
      'endcmap',
      'CMapName currentdict /CMap defineresource pop',
      'end',
      'end',
    ].join('\n');
    objects.push(
      `${fontId} 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding << /Type /Encoding /BaseEncoding /WinAnsiEncoding /Differences [ 129 /fi 141 /fl 143 /ff 173 /sfthyphen ] >> /ToUnicode ${toUnicodeId} 0 R >>\nendobj`
    );
    objects.push(
      `${toUnicodeId} 0 obj\n<< /Length ${Buffer.byteLength(cmap, 'utf8')} >>\nstream\n${cmap}\nendstream\nendobj`
    );
  } else {
    objects.push(`${fontId} 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj`);
  }

  let out = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(out, 'utf8'));
    out += obj + '\n';
  }
  const xref = Buffer.byteLength(out, 'utf8');
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    out += `${String(offsets[i]).padStart(10, '0')} 0000 n \n`;
  }
  out += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'utf8');
}
