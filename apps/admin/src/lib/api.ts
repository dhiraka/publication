import { Page, Section, Lead, Brand, CreatePageRequest, UpdatePageRequest, CreateLeadRequest, DashboardStats } from '@publication/shared';

const API_BASE = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001';

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });

  if (!res.ok) {
    const error = await res.json().catch(() => ({ message: res.statusText }));
    throw new Error(error.message || `API error: ${res.status}`);
  }

  return res.json();
}

export const api = {
  // Pages
  getPages: (brandId?: string) =>
    request<Page[]>(`/pages${brandId ? `?brandId=${brandId}` : ''}`),

  getPage: (id: string) =>
    request<Page>(`/pages/${id}`),

  createPage: (data: CreatePageRequest) =>
    request<Page>('/pages', { method: 'POST', body: JSON.stringify(data) }),

  updatePage: (id: string, data: UpdatePageRequest) =>
    request<Page>(`/pages/${id}`, { method: 'PUT', body: JSON.stringify(data) }),

  deletePage: (id: string) =>
    request<void>(`/pages/${id}`, { method: 'DELETE' }),

  getDashboard: (brandId?: string) =>
    request<DashboardStats>(`/pages/dashboard${brandId ? `?brandId=${brandId}` : ''}`),

  // Sections
  addSection: (pageId: string, data: { type: string; title: string; content?: Record<string, any> }) =>
    request<Section>(`/pages/${pageId}/sections`, { method: 'POST', body: JSON.stringify(data) }),

  updateSection: (pageId: string, sectionId: string, data: Partial<{ title: string; content: Record<string, any>; order: number }>) =>
    request<Section>(`/pages/${pageId}/sections/${sectionId}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),

  removeSection: (pageId: string, sectionId: string) =>
    request<void>(`/pages/${pageId}/sections/${sectionId}`, { method: 'DELETE' }),

  // Brands
  getBrands: () => request<Brand[]>('/brands'),
  getBrand: (id: string) => request<Brand>(`/brands/${id}`),

  // Leads
  getLeads: (filters?: { brandId?: string; pageId?: string }) => {
    const params = new URLSearchParams();
    if (filters?.brandId) params.set('brandId', filters.brandId);
    if (filters?.pageId) params.set('pageId', filters.pageId);
    const qs = params.toString();
    return request<Lead[]>(`/leads${qs ? `?${qs}` : ''}`);
  },

  submitLead: (data: CreateLeadRequest) =>
    request<Lead>('/leads', { method: 'POST', body: JSON.stringify(data) }),
};
