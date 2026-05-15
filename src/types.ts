export interface SeoFields {
  url: string;
  title: string;
  metaDescription: string;
  canonical: string;
  h1: string;
  robotsMeta: string;
  ogTitle: string;
  ogDescription: string;
  statusCode: number;
  checkedAt: string;
}

export interface Snapshot {
  domain: string;
  ranAt: string;
  pages: Record<string, SeoFields>;
}

export interface Regression {
  url: string;
  field: string;
  before: string;
  after: string;
}

export interface ToolResult {
  ok: boolean;
  data?: unknown;
  error?: string;
}
