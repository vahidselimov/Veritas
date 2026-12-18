'use client';

import React from 'react';
import { EXAMPLE_PASSAGES } from '@/lib/example';
import type { Passage } from './EvidenceCanvas';
import { ReticleCorners } from './ReticleCorners';

interface SamplePaperProps {
  activeCitation: number | null;
  renderActions: (passage: Passage) => React.ReactNode;
}

/** The page of the built-in sample document that the example answer cites. */
export const SamplePaper: React.FC<SamplePaperProps> = ({ activeCitation, renderActions }) => {
  const passage = (n: number) => {
    const { id, text } = EXAMPLE_PASSAGES[n - 1];
    const active = activeCitation === n;
    return (
      <div data-sample-passage={n}>
        <div className={`relative ${active ? 'bg-[#FBE3B4] px-4 py-3 animate-reticle-lock' : ''}`}>
          <ReticleCorners active={active} />
          <p>{text}</p>
        </div>
        {active && renderActions({ text, chunkId: id })}
      </div>
    );
  };

  return (
    <div lang="en" className="text-[15.5px] leading-[1.5] text-zinc-900 space-y-5">
      <p className="pb-3 border-b border-[#D4D2CA] font-sans text-[13px] text-zinc-600">MIT CSAIL Technical Report TR-2024-4409</p>
      <header>
        <h2 className="text-[22px] leading-[1.15] font-medium">
          Zero-Copy Asynchronous Pinned Allocations in High-Throughput GPGPU Kernels
        </h2>
        <p className="mt-2 text-zinc-600">
          Dr. E. Vance, System Architecture Laboratory, Department of Electrical Engineering &amp; Computer Science
        </p>
      </header>
      <p className="pl-4 border-l-2 border-zinc-700 text-zinc-700">
        Synchronous page-locking mechanisms introduce significant tail latencies in multi-gigabyte continuous tensor
        streaming workflows. In this paper, we evaluate a non-blocking allocation topology combining kernel-space unified
        memory rings with ring-pointer arbitration to overcome conventional host-to-device PCIe bottlenecks.
      </p>
      <h3 className="pt-2 text-[16px] font-medium">1. Foundations &amp; Virtual Memory Architecture</h3>
      <p>
        Traditional GPGPU pipelines require memory to be explicit host-pinned prior to initiating direct memory access
        (DMA) transfers. When executing high-concurrency micro-batch streams, frequent calls to standard memory locking
        APIs (e.g., <code className="font-mono text-[13px]">cudaHostRegister</code>) incur kernel-mode transitions and
        thread serialization.
      </p>
      {passage(1)}
      {passage(2)}
      {passage(3)}
      <p className="py-3 text-center font-mono text-[13px]">
        Γ(t) = lim_{'{Δt→0}'} [ Σ_{'{k=1}^N'} (B_k · η_k) / (T_DMA + δ_TLB) ] ≈ 62.84 GB/s
      </p>
      <p>
        This behavior confirms that separating buffer lifecycle from driver interrupt scheduling guarantees deterministic
        execution bounds for real-time model serving.
      </p>
      <p className="pt-4 border-t border-[#D4D2CA] font-sans text-[13px] text-zinc-600">MIT CSAIL Systems</p>
    </div>
  );
};
