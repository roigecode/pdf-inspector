import type {
  ActiveContentFinding,
  AttackReport,
  DocumentInfo,
  HiddenContentFinding,
  OperatorTrace,
  RemovalSummary,
  WatermarkFinding,
} from "@/domain/watermark/model";

/** One rendered row in the decompiler feed. `key` is a stable React key. */
export type FeedItem =
  | { key: string; kind: "status"; stage: string; message: string }
  | { key: string; kind: "document"; document: DocumentInfo }
  | { key: string; kind: "page"; page: number; totalPages: number; width: number; height: number }
  | { key: string; kind: "trace"; page: number; findingId: string; ops: OperatorTrace[] }
  | { key: string; kind: "watermark"; finding: WatermarkFinding }
  | { key: string; kind: "active"; finding: ActiveContentFinding }
  | { key: string; kind: "hidden"; finding: HiddenContentFinding }
  | { key: string; kind: "removal"; summary: RemovalSummary }
  | { key: string; kind: "attack"; attack: AttackReport }
  | { key: string; kind: "result"; fileName: string; stats: Record<string, string | number> }
  | { key: string; kind: "error"; message: string };

/**
 * Watermark events arrive per page under one stable id — fold each new
 * finding into the previous one: union pages, merge geometry/evidence maps.
 */
export function mergeFinding(
  prev: WatermarkFinding | undefined,
  next: WatermarkFinding,
): WatermarkFinding {
  if (!prev) return next;
  return {
    ...next,
    pages: [...new Set([...prev.pages, ...next.pages])].sort((a, b) => a - b),
    geometry: { ...prev.geometry, ...next.geometry },
    evidence: { ...prev.evidence, ...next.evidence },
  };
}

/** Insert or replace the feed item sharing `item.key` (keeps original position). */
export function upsertFeedItem(feed: FeedItem[], item: FeedItem): FeedItem[] {
  const idx = feed.findIndex((i) => i.key === item.key);
  if (idx < 0) return [...feed, item];
  const copy = feed.slice();
  copy[idx] = item;
  return copy;
}
