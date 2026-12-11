import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LiveTrackRecordSection } from '../components/LiveTrackRecordSection';

function record(gradedCount: number, hits: number) {
  return {
    totalLocked: gradedCount,
    graded4hCount: gradedCount,
    graded24hCount: gradedCount,
    hits4h: hits,
    hits24h: hits,
    winRate4hPct: gradedCount > 0 ? (hits / gradedCount) * 100 : null,
    winRate24hPct: gradedCount > 0 ? (hits / gradedCount) * 100 : null,
    overallWinRatePct: 99.9,
    updatedAt: '2026-12-11T21:00:00.000Z',
    recentEntries: [],
  };
}

function mockTrackRecord(body: unknown) {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    ),
  );
}

describe('live hit rate shows its N and holds the percentage back below 10 calls', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([0, 1, 9])('N=%i: "Not enough calls yet", no percentage, N still shown', async (n) => {
    const hits = Math.min(n, 1);
    mockTrackRecord(record(n, hits));
    render(<LiveTrackRecordSection />);

    await waitFor(() => {
      expect(screen.getByTestId('track-record-accuracy-24h')).toHaveTextContent('Not enough calls yet');
    });
    expect(screen.getByTestId('track-record-accuracy-4h')).toHaveTextContent('Not enough calls yet');
    expect(screen.getByTestId('track-record-accuracy-24h')).not.toHaveTextContent('%');
    expect(screen.getByTestId('track-record-accuracy-24h-n')).toHaveTextContent(`${hits}/${n} right`);
    // pooled overallWinRatePct is never rendered as a headline
    expect(screen.queryByText(/99\.9/)).toBeNull();
  });

  it('N=10: percentage appears and N is shown beside it', async () => {
    mockTrackRecord(record(10, 7));
    render(<LiveTrackRecordSection />);

    await waitFor(() => {
      expect(screen.getByTestId('track-record-accuracy-24h')).toHaveTextContent('70.0%');
    });
    expect(screen.getByTestId('track-record-accuracy-24h')).not.toHaveTextContent('Not enough calls yet');
    expect(screen.getByTestId('track-record-accuracy-24h-n')).toHaveTextContent('7/10 right');
    expect(screen.getByTestId('track-record-accuracy-4h-n')).toHaveTextContent('7/10 right');
  });
});
