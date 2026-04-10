import { Injectable, NotFoundException, ConflictException } from '@nestjs/common';
import { Page, Section } from '@publication/shared';
import { createPage, createSection, generateSlug } from './page.entity';
import { CreatePageDto } from './dto/create-page.dto';
import { UpdatePageDto } from './dto/update-page.dto';
import { UpdateSectionDto } from './dto/update-section.dto';
import { v4 as uuid } from 'uuid';
import { AnalyticsService } from '../analytics/analytics.service';
import { loadStore, saveStore, serializeMap, deserializeMap } from '../store';

// Config
const MAX_SECTIONS_PER_PAGE = 20;
const SLUG_MAX_LEN = 128;
const DEFAULT_THEME_PRIMARY = '#000000';
const DEFAULT_THEME_SECONDARY = '#ffffff';
const DEFAULT_FONT = 'system-ui';
const AUTOSAVE_THROTTLE_MS = 1500;

type PageStatus = 'draft' | 'published' | 'archived';

interface PagesStoreData {
  pages: [string, Page][];
  slugIndex: [string, string][];
  slugRedirects: [string, string][];
}

@Injectable()
export class PagesService {
  private pages: Map<string, Page>;
  private slugIndex: Map<string, string>;
  private slugRedirects: Map<string, string>;

  // Autosave tracking
  private _autosaveTimers: Map<string, NodeJS.Timeout> = new Map();
  private _lastSaveTimestamps: Map<string, number> = new Map();

  constructor(private readonly analyticsService: AnalyticsService) {
    const data = loadStore<PagesStoreData>('pages', {
      pages: [],
      slugIndex: [],
      slugRedirects: [],
    });
    this.pages = deserializeMap(data.pages);
    this.slugIndex = deserializeMap(data.slugIndex);
    this.slugRedirects = deserializeMap(data.slugRedirects);
  }

  private persist() {
    saveStore('pages', {
      pages: serializeMap(this.pages),
      slugIndex: serializeMap(this.slugIndex),
      slugRedirects: serializeMap(this.slugRedirects),
    });
  }

  // ---------- Page CRUD ----------

  async findAll(brandId?: string, status?: string, sortBy?: string, limit?: number): Promise<Page[]> {
    let pages = Array.from(this.pages.values());
    if (brandId) {
      pages = pages.filter((p) => p.brandId === brandId);
    }
    if (status) {
      pages = pages.filter((p) => p.status === status);
    }
    if (sortBy === 'title') {
      pages.sort((a, b) => a.title.localeCompare(b.title));
    } else if (sortBy === 'updated') {
      pages.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
    } else if (sortBy === 'created') {
      pages.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    } else {
      pages.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
    }
    if (limit && limit > 0) {
      pages = pages.slice(0, limit);
    }
    return pages;
  }

  async findById(id: string): Promise<Page> {
    const page = this.pages.get(id);
    if (!page) {
      throw new NotFoundException(`Page ${id} not found`);
    }
    return page;
  }

  async findBySlug(slug: string): Promise<Page> {
    const redirectTarget = this.slugRedirects.get(slug);
    if (redirectTarget) {
      const pageId = this.slugIndex.get(redirectTarget);
      if (pageId) {
        return this.findById(pageId);
      }
    }

    const pageId = this.slugIndex.get(slug);
    if (!pageId) {
      throw new NotFoundException(`Page with slug "${slug}" not found`);
    }
    return this.findById(pageId);
  }

  async create(dto: CreatePageDto): Promise<Page> {
    if (dto.templateId) {
      return this._cloneFromTemplate(dto.templateId, dto);
    }

    const slug = generateSlug(dto.title);
    if (slug.length > SLUG_MAX_LEN) {
      throw new ConflictException('Title too long for slug generation');
    }
    if (this.slugIndex.has(slug)) {
      throw new ConflictException(`Slug "${slug}" is already in use`);
    }

    const page = createPage(dto.title, dto.brandId);
    this.pages.set(page.id, page);
    this.slugIndex.set(page.slug, page.id);

    this.analyticsService.trackEvent('page_created', { pageId: page.id, brandId: dto.brandId, slug: page.slug });

    this.persist();
    return page;
  }

  async update(id: string, dto: UpdatePageDto): Promise<Page> {
    const page = await this.findById(id);

    if (dto.title && dto.title !== page.title) {
      const newSlug = generateSlug(dto.title);

      if (newSlug.length > SLUG_MAX_LEN) {
        throw new ConflictException('Title too long for slug generation');
      }

      const existingPageId = this.slugIndex.get(newSlug);
      if (existingPageId && existingPageId !== id) {
        throw new ConflictException(`Slug "${newSlug}" is already in use`);
      }

      if (page.slug !== newSlug) {
        this.slugRedirects.set(page.slug, newSlug);
        this.slugIndex.set(newSlug, id);
      }

      page.title = dto.title;
      page.slug = newSlug;
    }

    if (dto.status) {
      const oldStatus = page.status;
      if (oldStatus === 'archived' && dto.status === 'published') {
        console.log(`[Pages] Direct archived->published transition for ${id}`);
      }
      page.status = dto.status;

      if (dto.status === 'published' && oldStatus !== 'published') {
        this.analyticsService.trackEvent('page_published', { pageId: id, slug: page.slug });
      }
    }

    if (dto.theme) {
      page.theme = {
        primaryColor: dto.theme.primaryColor || page.theme?.primaryColor || DEFAULT_THEME_PRIMARY,
        secondaryColor: dto.theme.secondaryColor || page.theme?.secondaryColor || DEFAULT_THEME_SECONDARY,
        fontFamily: dto.theme.fontFamily || page.theme?.fontFamily || DEFAULT_FONT,
        headerStyle: dto.theme.headerStyle || page.theme?.headerStyle || 'centered',
      };
    }

    page.updatedAt = new Date().toISOString();

    this.analyticsService.trackEvent('page_updated', { pageId: id });
    this.persist();
    return page;
  }

  async delete(id: string): Promise<void> {
    const page = await this.findById(id);
    this.slugIndex.delete(page.slug);
    this.pages.delete(id);

    this.analyticsService.trackEvent('page_deleted', { pageId: id, slug: page.slug });
    this.persist();
  }

  // ---------- Section management ----------

  async addSection(pageId: string, type: Section['type'], title: string, content: Record<string, any> = {}): Promise<Section> {
    const page = await this.findById(pageId);
    if (page.sections.length >= MAX_SECTIONS_PER_PAGE) {
      throw new ConflictException(`Maximum ${MAX_SECTIONS_PER_PAGE} sections per page`);
    }
    const order = page.sections.length;
    const section = createSection(type, title, content, order);
    page.sections.push(section);
    page.updatedAt = new Date().toISOString();
    this.persist();
    return section;
  }

  async updateSection(pageId: string, sectionId: string, dto: UpdateSectionDto): Promise<Section> {
    const page = await this.findById(pageId);
    const section = page.sections.find((s) => s.id === sectionId);
    if (!section) {
      throw new NotFoundException(`Section ${sectionId} not found`);
    }

    if (dto.title !== undefined) section.title = dto.title;
    if (dto.content !== undefined) Object.assign(section.content, dto.content);
    if (dto.order !== undefined) section.order = dto.order;

    page.updatedAt = new Date().toISOString();
    this.persist();
    return section;
  }

  async removeSection(pageId: string, sectionId: string): Promise<void> {
    const page = await this.findById(pageId);
    const index = page.sections.findIndex((s) => s.id === sectionId);
    if (index === -1) {
      throw new NotFoundException(`Section ${sectionId} not found`);
    }
    page.sections.splice(index, 1);
    page.sections.forEach((s, i) => (s.order = i));
    page.updatedAt = new Date().toISOString();
    this.persist();
  }

  async reorderSections(pageId: string, sectionIds: string[]): Promise<Section[]> {
    const page = await this.findById(pageId);
    const reordered: Section[] = [];
    for (let i = 0; i < sectionIds.length; i++) {
      const s = page.sections.find((sec) => sec.id === sectionIds[i]);
      if (s) {
        s.order = i;
        reordered.push(s);
      }
    }
    for (const s of page.sections) {
      if (!sectionIds.includes(s.id)) {
        s.order = reordered.length;
        reordered.push(s);
      }
    }
    page.sections = reordered;
    page.updatedAt = new Date().toISOString();
    this.persist();
    return reordered;
  }

  // ---------- Template cloning ----------

  private async _cloneFromTemplate(templateId: string, dto: CreatePageDto): Promise<Page> {
    const template = await this.findById(templateId);

    const slug = generateSlug(dto.title);
    if (this.slugIndex.has(slug)) {
      throw new ConflictException(`Slug "${slug}" is already in use`);
    }

    const newPage: Page = {
      ...template,
      id: uuid(),
      title: dto.title,
      slug,
      brandId: dto.brandId,
      status: 'draft',
      sections: template.sections.map(s => ({ ...s, id: uuid(), content: JSON.parse(JSON.stringify(s.content)) })),
      theme: template.theme ? { ...template.theme } : undefined,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    this.pages.set(newPage.id, newPage);
    this.slugIndex.set(newPage.slug, newPage.id);

    this.analyticsService.trackEvent('page_cloned', { templateId, newPageId: newPage.id });

    this.persist();
    return newPage;
  }

  // ---------- Autosave ----------

  async autosaveSectionContent(pageId: string, sectionId: string, content: Record<string, any>): Promise<{ saved: boolean; throttled: boolean }> {
    const key = `${pageId}:${sectionId}`;
    const now = Date.now();
    const lastSave = this._lastSaveTimestamps.get(key) || 0;

    if (now - lastSave < AUTOSAVE_THROTTLE_MS) {
      if (this._autosaveTimers.has(key)) {
        clearTimeout(this._autosaveTimers.get(key)!);
      }
      this._autosaveTimers.set(key, setTimeout(async () => {
        await this.updateSection(pageId, sectionId, { content });
        this._lastSaveTimestamps.set(key, Date.now());
        this._autosaveTimers.delete(key);
      }, AUTOSAVE_THROTTLE_MS));
      return { saved: false, throttled: true };
    }

    await this.updateSection(pageId, sectionId, { content });
    this._lastSaveTimestamps.set(key, now);
    return { saved: true, throttled: false };
  }

  // ---------- Bulk operations ----------

  async bulkUpdateStatus(pageIds: string[], status: PageStatus): Promise<{ updated: number; failed: string[] }> {
    let updated = 0;
    const failed: string[] = [];

    for (const id of pageIds) {
      try {
        await this.update(id, { status });
        updated++;
      } catch (err) {
        failed.push(id);
      }
    }

    return { updated, failed };
  }

  // ---------- Search ----------

  async searchPages(query: string, brandId?: string): Promise<Page[]> {
    const q = query.toLowerCase();
    let pages = Array.from(this.pages.values());
    if (brandId) {
      pages = pages.filter((p) => p.brandId === brandId);
    }
    return pages.filter((p) => {
      if (p.title.toLowerCase().includes(q)) return true;
      if (p.slug.includes(q)) return true;
      for (const s of p.sections) {
        if (s.title.toLowerCase().includes(q)) return true;
        if (JSON.stringify(s.content).toLowerCase().includes(q)) return true;
      }
      return false;
    });
  }

  // ---------- Validation helpers ----------

  validatePageData(data: any): { valid: boolean; errors: string[] } {
    const errors: string[] = [];
    if (!data.title || typeof data.title !== 'string' || data.title.trim().length === 0) {
      errors.push('Title is required');
    }
    if (data.title && data.title.length > 200) {
      errors.push('Title must be under 200 characters');
    }
    if (!data.brandId || typeof data.brandId !== 'string') {
      errors.push('Brand ID is required');
    }
    if (data.status && !['draft', 'published', 'archived'].includes(data.status)) {
      errors.push('Invalid status');
    }
    return { valid: errors.length === 0, errors };
  }

  // ---------- Export ----------

  async exportPageData(id: string): Promise<any> {
    const page = await this.findById(id);

    return {
      page: {
        id: page.id,
        title: page.title,
        slug: page.slug,
        status: page.status,
        sections: page.sections,
        theme: page.theme,
        createdAt: page.createdAt,
        updatedAt: page.updatedAt,
      },
      exportedAt: new Date().toISOString(),
    };
  }
}
