import { HTTPService } from "../services/http.service.js";
import type { ExplorerDocument, ExplorerResult } from "../types/explorer.models.js";

const BASE = "designer/explorer";

/**
 * The Explorer as one document (MACHHUB 2): read it, preview a change to it,
 * and apply folders and items, by path and name rather than record id.
 *
 * A hosted app reaches it only for a signed-in user with the Collections
 * feature, and it acts as that user: folder by folder, item by item.
 * It never deletes anything and never changes access.
 */
export class Explorer {
  private httpService: HTTPService;

  constructor(httpService: HTTPService) {
    this.httpService = httpService;
  }

  /** What the person may view: their folders and items. */
  async get(): Promise<ExplorerDocument> {
    const doc = await this.httpService.request.get<Partial<ExplorerDocument> | null>(BASE);
    return { folders: doc?.folders ?? [], items: doc?.items ?? [] };
  }

  /** What applying the document would do. Changes nothing. */
  async validate(doc: Partial<ExplorerDocument>): Promise<ExplorerResult> {
    return this.httpService.request.withJSON({ ...withDefaults(doc) }).post<ExplorerResult>(`${BASE}/validate`);
  }

  /**
   * Makes the folders, moves the items and saves their content. A workflow
   * is made as an unpublished draft. Applying twice changes nothing the
   * second time. A document that cannot be applied is refused whole.
   */
  async apply(doc: Partial<ExplorerDocument>): Promise<ExplorerResult> {
    return this.httpService.request.withJSON({ ...withDefaults(doc) }).put<ExplorerResult>(BASE);
  }
}

const withDefaults = (doc: Partial<ExplorerDocument>): ExplorerDocument => ({
  folders: doc.folders ?? [],
  items: doc.items ?? [],
});
