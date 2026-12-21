export interface PaginationResult<T> {
  pageItems: T[];
  page: number;
  totalPages: number;
}

export function paginate<T>(
  items: readonly T[],
  requestedPage: number,
  pageSize: number
): PaginationResult<T> {
  const safePageSize = Number.isFinite(pageSize) && pageSize > 0 ? Math.floor(pageSize) : 1;
  const totalPages = Math.max(1, Math.ceil(items.length / safePageSize));
  const rawPage = Number.isFinite(requestedPage) ? Math.floor(requestedPage) : 1;
  const page = Math.min(totalPages, Math.max(1, rawPage));
  const start = (page - 1) * safePageSize;
  return {
    pageItems: items.slice(start, start + safePageSize),
    page,
    totalPages,
  };
}
