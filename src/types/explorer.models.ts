/** What an Explorer item is. Only the first three carry content an app can send. */
export type ExplorerItemType = "collection" | "report" | "artifact" | "screen" | "process" | "workflow";

/**
 * One item in an Explorer document, found by `type` and `name`.
 * A workflow carries `definition` (its YAML), an Artifact or Report `content`.
 * Collections, processes and screens are only placed, never created.
 */
export interface ExplorerItem {
  /** Folder path from the Workspace root, joined with "/". "" is the root. */
  folder: string;
  type: ExplorerItemType;
  name: string;
  definition?: string;
  content?: unknown;
}

/** The Explorer as one document: folder paths, and the items filed in them. */
export interface ExplorerDocument {
  folders: string[];
  items: ExplorerItem[];
}

export type ExplorerActionKind = "folder" | "item";

export interface ExplorerAction {
  kind: ExplorerActionKind;
  folder: string;
  type?: ExplorerItemType;
  name?: string;
  do: "create" | "move" | "save" | "unchanged" | "skip";
  /** Set when `do` is "save": a new draft, or a Report's next version. */
  saved?: "draft" | "version";
  /** Set when `do` is "skip". */
  reason?: string;
}

export interface ExplorerResult {
  /** False for `validate`, true for `apply`. */
  applied: boolean;
  actions: ExplorerAction[];
  skipped: number;
}
