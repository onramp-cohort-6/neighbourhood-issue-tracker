"use client";

import { useT } from "@/i18n/provider";

type Props = { query: { hasNextPage: boolean; isFetchingNextPage: boolean; fetchNextPage: () => unknown } };

export function LoadMore({ query }: Props) {
  const t = useT();
  if (!query.hasNextPage) return null;
  return (
    <button type="button" className="button secondary load-more" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
      {t(query.isFetchingNextPage ? "common.loading" : "common.loadMore")}
    </button>
  );
}
