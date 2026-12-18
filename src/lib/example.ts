/** The example answer opened by "How it works". Its passages are printed on the built-in sample page. */
import type { StoredTurn } from '@/lib/library';
import type { MessageKey } from '@/lib/i18n/messages';

export const EXAMPLE_ID = 'example';
export const SAMPLE_PAGE = { documentId: 'cuda_kernel', documentName: 'cuda_kernel.pdf', page: 4, totalPages: 18 };

export const EXAMPLE_PASSAGES = [
  {
    id: 'cuda_kernel-chunk-0',
    text: 'By bypassing the standard runtime pinned memory allocations through unified virtual memory addressing and custom ring-buffer pools, the CUDA host allocator completely eliminates runtime kernel page locking faults. In typical synchronous drivers, operating systems incur non-trivial TLB invalidation and mprotect overhead when pinning memory slabs.',
  },
  {
    id: 'cuda_kernel-chunk-1',
    text: 'Furthermore, asynchronous Direct Memory Access (DMA) transfers are directly mapped into contiguous physical host registers, ensuring predictable p99 throughput without TLB thrashing or PCI-e saturation bottlenecks during massive mini-batch pipelining.',
  },
  {
    id: 'cuda_kernel-chunk-2',
    text: 'Benchmarking on eight interconnected H100 SXM5 nodes demonstrates that zero-copy ring arbiter streaming achieves 98.4% of peak PCIe Gen5 line-rate bandwidth (62.8 GB/s), compared to only 71.2% observed in default unified memory drivers under heavy thrash conditions.',
  },
];

const box = { x: 0.08, y: 0.28, w: 0.84, h: 0.12 };

export function exampleTurn(t: (key: MessageKey) => string): StoredTurn {
  return {
    question: t('stream.how_does_the_custom'),
    answer: t('example.answer'),
    model: '',
    sources: EXAMPLE_PASSAGES.map(({ id, text }, i) => ({
      documentName: SAMPLE_PAGE.documentName,
      denseScore: 0,
      sparseScore: 0,
      rrfScore: 0,
      chunk: {
        id, documentId: SAMPLE_PAGE.documentId, chunkIndex: i, readingOrder: i, columnIndex: 0, charStartIndex: 0,
        charEndIndex: text.length, blockType: 'paragraph', pageNumber: SAMPLE_PAGE.page, content: text, bbox: box, tokenCount: 0,
      },
    })),
  };
}
