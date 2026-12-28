import { HTTPService, pathSegment } from "../services/http.service.js";
import { CollectionAuth } from "./collection-auth.js";
import { MQTTService } from "../services/mqtt.service.js";
import { BasicOperator, Operator } from "../types/operator.models.js";
import { RecordID, RecordIDToString, unescapeRecordIDPart } from "../types/recordID.models.js";
import { CollectionView, CreateViewInput, Deleted, RecordHistoryPage, RecordHistoryQuery, UpdateViewInput } from "../types/workspace.models.js";

export class CollectionError extends Error {
  public operation: string;
  public collectionName: string;
  public originalError: Error;

  constructor(operation: string, collectionName: string, originalError: Error) {
    super(`Collection operation '${operation}' failed on '${collectionName}': ${originalError.message}`);
    this.name = 'CollectionError';
    this.operation = operation;
    this.collectionName = collectionName;
    this.originalError = originalError;
  }
}

export class Collection {
  protected httpService: HTTPService;
  protected mqttService: MQTTService | null;
  protected collectionName: string;
  protected queryParams: Record<string, any> = {};
  protected orFilters: Array<{ fieldName: string; operator: Operator; value: any }> = [];
  protected orArrayFilters: Array<{ arrayField: string; subField: string; operator: BasicOperator; value: any }> = [];

  constructor(httpService: HTTPService, mqttService: MQTTService | null, collectionName: string) {
    this.httpService = httpService;
    this.mqttService = mqttService;
    this.collectionName = collectionName;
  }

  /**
   * Sign-in for this collection's app users: records of a collection with
   * sign-in switched on, who sign in with email and password. Needs MACHHUB 2.
   */
  get auth(): CollectionAuth {
    return new CollectionAuth(this.httpService, this.collectionName);
  }


  filter(fieldName: string, operator: Operator, value: any): Collection {
    this.queryParams[`filter[${fieldName}][${operator}][${typeof value}]`] = value;
    return this;
  }

  /**
   * Add a filter condition joined with OR logic.
   * Multiple orFilter() calls are OR'd together and the resulting group
   * is AND'd with any regular filter() conditions.
   *
   * Example: find records where status is 'active' OR 'pending'
   *   .orFilter('status', '=', 'active')
   *   .orFilter('status', '=', 'pending')
   */
  orFilter(fieldName: string, operator: Operator, value: any): Collection {
    this.orFilters.push({ fieldName, operator, value });
    return this;
  }

  /**
   * Add an array-element filter condition joined with OR logic.
   * Multiple orFilterInArray() calls are OR'd together and the resulting
   * group is AND'd with any regular filter() conditions.
   *
   * Example: find records where any line has itemId = 'items:a' OR itemId = 'items:b'
   *   .orFilterInArray('orderLines', 'itemId', '=', 'items:a')
   *   .orFilterInArray('orderLines', 'itemId', '=', 'items:b')
   */
  orFilterInArray(arrayField: string, subField: string, operator: BasicOperator, value: any): Collection {
    this.orArrayFilters.push({ arrayField, subField, operator, value });
    return this;
  }

  private buildQueryParams(): Record<string, any> {
    const params: Record<string, any> = { ...this.queryParams };
    this.orFilters.forEach((f, i) => {
      params[`filter_or[${i}][${f.fieldName}][${f.operator}][${typeof f.value}]`] = f.value;
    });
    const offset = this.orFilters.length;
    this.orArrayFilters.forEach((f, i) => {
      params[`filter_or[${offset + i}][${f.arrayField}.${f.subField}][ARRAY_WHERE_${f.operator}][${typeof f.value}]`] = f.value;
    });
    return params;
  }

  /**
   * Filter records where a JSON array field contains at least one element
   * matching a sub-field condition.
   *
   * Example: find all POs where any line has itemId = 'items:abc123'
   *   .filterInArray('orderLines', 'itemId', '=', 'items:abc123')
   *
   * Generates SurrealDB: `orderLines`[WHERE `itemId` = 'items:abc123']
   */
  filterInArray(arrayField: string, subField: string, operator: BasicOperator, value: any): Collection {
    this.queryParams[`filter[${arrayField}.${subField}][ARRAY_WHERE_${operator}][${typeof value}]`] = value;
    return this;
  }

  sort(field: string, direction: "asc" | "desc" = "asc"): Collection {
    this.queryParams.sort = `[${field}][${direction}]`;
    return this;
  }

  limit(limit: number): Collection {
    this.queryParams.limit = limit;
    return this;
  }

  offset(offset: number): Collection {
    this.queryParams.offset = offset;
    return this;
  }

  expand(fields: string | string[]): Collection {
    this.queryParams.expand = Array.isArray(fields) ? fields.join(",") : fields;
    return this;
  }

  /**
   * On GET the query options ride in the URL, and the API server reads the
   * request line and the headers into one fixed buffer - a filter set of a few
   * dozen clauses overflows it and comes back as 431 Request Header Fields Too
   * Large before the request is ever routed. Past this budget the same options
   * are sent as a JSON body to the PATCH twin of the endpoint, which is
   * identical server-side. GET is kept below the budget so the SDK still works
   * against API builds that predate the PATCH routes, whose buffer is 4KB total
   * - and the headers (a JWT Authorization can be 1.5KB on its own) come out of
   * that same 4KB, so the budget for the query string alone has to stay well
   * under it. Measured cliff on an unpatched server: ~3.5KB of URL with curl's
   * minimal headers.
   */
  private static readonly QUERY_STRING_BUDGET = 1200;

  private async requestWithParams<T>(path: string, params: Record<string, any>): Promise<T> {
    const encoded = new URLSearchParams(params as Record<string, string>).toString();
    if (encoded.length > Collection.QUERY_STRING_BUDGET) {
      return await this.httpService.request.withJSON(params).patch<T>(path);
    }
    return await this.httpService.request.get<T>(path, params);
  }

  // The id as "table:id", refused unless it names a record of this collection.
  // MACHHUB's tables are "<workspace>.<collection>", such as plant.orders.
  private ownRecordID(id: string | RecordID): string {
    const resolved = typeof id === "string" ? id : RecordIDToString(id);
    if (!resolved) {
      throw new Error("ID must be provided");
    }
    const table = unescapeRecordIDPart(resolved.slice(0, Math.max(resolved.indexOf(":"), 0)).replace(/^\((.*)\)$/, "$1"));
    if (table !== this.collectionName && !table.endsWith(`.${this.collectionName}`)) {
      throw new Error(`'${resolved}' is not a record of this collection`);
    }
    return resolved;
  }

  /**
   * The collection's views the caller can see: shared Table, Form and Gallery
   * views, and their own (MACHHUB 2).
   */
  async views(): Promise<CollectionView[]> {
    const res = await this.httpService.request.get<{ items: CollectionView[] | null }>(
      `collections/${encodeURIComponent(this.collectionName)}/views`
    );
    return res?.items ?? [];
  }

  /** One of the collection's views by its id (MACHHUB 2). */
  async view(viewID: string): Promise<CollectionView> {
    return await this.httpService.request.get<CollectionView>(
      `collections/${encodeURIComponent(this.collectionName)}/views/${encodeURIComponent(viewID)}`
    );
  }

  /**
   * Adds a view: the signed-in user's own, or with `shared` one everyone who
   * can see the collection sees (that needs edit on it). A developer key with
   * no signed-in user makes only shared views, and needs the config write
   * scope. Needs MACHHUB 2.
   */
  async createView(input: CreateViewInput): Promise<CollectionView> {
    return await this.httpService.request
      .withJSON({ ...input })
      .post<CollectionView>(`collections/${encodeURIComponent(this.collectionName)}/views`);
  }

  /** Changes a view's name, config or order. Needs MACHHUB 2. */
  async updateView(viewID: string, input: UpdateViewInput): Promise<CollectionView> {
    if (input.name === undefined && input.config === undefined && input.order === undefined) {
      throw new Error("Nothing to change: give `name`, `config` or `order`.");
    }
    return await this.httpService.request
      .withJSON({ ...input })
      .patch<CollectionView>(`collections/${encodeURIComponent(this.collectionName)}/views/${encodeURIComponent(viewID)}`);
  }

  /** Deletes a view. The collection's default view cannot be deleted (409). Needs MACHHUB 2. */
  async deleteView(viewID: string): Promise<Deleted> {
    return await this.httpService.request.delete<Deleted>(
      `collections/${encodeURIComponent(this.collectionName)}/views/${encodeURIComponent(viewID)}`
    );
  }

  /**
   * A page of one record's value history, newest first. Pass the page's
   * `next` as `before` for the page after. Answers 503 when the collection
   * does not keep record history. Needs MACHHUB 2.
   */
  async history(recordId: string | RecordID, options: RecordHistoryQuery = {}): Promise<RecordHistoryPage> {
    const resolved = typeof recordId === "string" ? recordId : RecordIDToString(recordId);
    const params: Record<string, string> = {};
    if (options.before) params.before = options.before;
    if (options.limit !== undefined) params.limit = String(options.limit);
    const res = await this.httpService.request.get<RecordHistoryPage>(
      `collections/${encodeURIComponent(this.collectionName)}/records/${encodeURIComponent(resolved)}/history`,
      params
    );
    return { items: res?.items ?? [], next: res?.next ?? "" };
  }

  async first(): Promise<any> {
    const results = await this.limit(1).getAll();
    return results[0] ?? null
  }

  async getAll(options?: { expand?: string | string[], fields?: string | string[] }): Promise<any[]> {
    try {
      if (options?.expand) {
        this.queryParams.expand = Array.isArray(options.expand) ? options.expand.join(",") : options.expand
      }
      if (options?.fields) {
        this.queryParams.fields = Array.isArray(options.fields) ? options.fields.join(",") : options.fields
      }
      return await this.requestWithParams<any[]>(pathSegment(this.collectionName) + "/all", this.buildQueryParams());
    } catch (error) {
      throw new CollectionError('getAll', this.collectionName, error as Error);
    }
  }

  async count(): Promise<number> {
    try {
      const response = await this.requestWithParams<{ count: number }>(`${pathSegment(this.collectionName)}/count`, this.buildQueryParams());
      return response.count;
    } catch (error) {
      throw new CollectionError('count', this.collectionName, error as Error);
    }
  }
  
  async getOne(id: string | RecordID, options?: { expand?: string | string[] }): Promise<any> {
    try {
      const resolvedId = this.ownRecordID(id);
      const queryParams: any = {};

      // Handle expand parameter
      if (options?.expand) {
        queryParams.expand = Array.isArray(options.expand)
          ? options.expand.join(',')
          : options.expand;
      }

      return await this.httpService.request.get(encodeURIComponent(resolvedId), queryParams);
    } catch (error) {
      throw new CollectionError('getOne', this.collectionName, error as Error);
    }
  }
  async create(data: Record<string, any>): Promise<any> {
    try {
      const formData = new FormData();

      for (const [key, value] of Object.entries(data)) {
        if (typeof File !== 'undefined' && value instanceof File) {
          formData.append(key, value, value.name);
          data[key] = value.name;
        } else if (
          typeof File !== 'undefined' &&
          Array.isArray(value) &&
          value.length > 0 &&
          value[0] instanceof File
        ) {
          const names: string[] = [];
          for (const file of value as File[]) {
            formData.append(key, file, file.name);
            names.push(file.name);
          }
          data[key] = names;
        }
      }
      formData.append("record", JSON.stringify(data))
      return await this.httpService.request
        .withBody(formData)
        .post(pathSegment(this.collectionName));
    } catch (error) {
      throw new CollectionError("create", this.collectionName, error as Error);
    }
  }

  async update(id: string | RecordID, data: Record<string, any>): Promise<any> {
    try {
      const resolvedId = this.ownRecordID(id);
      const formData = new FormData();

      for (const [key, value] of Object.entries(data)) {
        if (typeof File !== 'undefined' && value instanceof File) {
          formData.append(key, value, value.name);
          data[key] = value.name;
        } else if (
          typeof File !== 'undefined' &&
          Array.isArray(value) &&
          value.length > 0 &&
          value.some((v: unknown) => v instanceof File)
        ) {
          const names: string[] = [];
          for (const item of value as (string | File)[]) {
            if (item instanceof File) {
              formData.append(key, item, item.name);
              names.push(item.name);
            } else {
              names.push(item);
            }
          }
          data[key] = names;
        }
      }
      formData.append("record", JSON.stringify(data));

      return await this.httpService.request
        .withBody(formData)
        .put(encodeURIComponent(resolvedId));
    } catch (error) {
      throw new CollectionError('update', this.collectionName, error as Error);
    }
  }

  async delete(id: string | RecordID): Promise<any> {
    try {
      const resolvedId = this.ownRecordID(id);
      return await this.httpService.request.delete(encodeURIComponent(resolvedId));
    } catch (error) {
      throw new CollectionError('delete', this.collectionName, error as Error);
    }
  }

  async getFile(fileName: string, fieldName: string, recordID: string): Promise<Blob> {
    try {
      return await this.httpService.request.withJSON({
        fileName,
        collectionName: this.collectionName,
        fieldName,
        recordID
      }).patch("file");
    } catch (error) {
      throw new CollectionError('getFile', this.collectionName, error as Error);
    }
  }

}
