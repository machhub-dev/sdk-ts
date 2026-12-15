export interface RecordID {
    Table: string;
    ID: string;
}

/**
 * The ID part of a record ID as stored. SurrealDB prints an ID that is not plain
 * alphanumeric in brackets (domains:⟨plant-1⟩, or with backticks), while the
 * API's JSON RecordIDs carry the bare ID (plant-1).
 */
export function unescapeRecordIDPart(id: string): string {
    const bracketed = id.length >= 2 && ((id.startsWith("⟨") && id.endsWith("⟩")) || (id.startsWith("`") && id.endsWith("`")));
    if (!bracketed) return id;
    return id.slice(1, -1).replace(/\\(.)/g, "$1");
}

/** A "table:id" string in one form, so domains:⟨plant-1⟩ and domains:plant-1
 * compare equal. Strings with no table are returned as they are. */
export function normalizeRecordIDString(id: string): string {
    const at = id.indexOf(":");
    if (at < 0) return id;
    return id.slice(0, at) + ":" + unescapeRecordIDPart(id.slice(at + 1));
}

export function StringToRecordID(id: string): RecordID {
    const at = id.indexOf(":");
    if (at <= 0 || at === id.length - 1) return emptyRecordID();
    const table = id.slice(0, at);
    return {
        Table: containsSpace(table) ? `(${table})` : table,
        ID: unescapeRecordIDPart(id.slice(at + 1))
    };
}

export function RecordIDToString(recordID: RecordID | undefined): string {
    if (recordID != undefined) {
        return recordID.Table + ":" + recordID.ID;
    } else {
        return "";
    }
}

/**
 * Any record reference as one "table:id" string: a "table:id" string (in either
 * escape form), a {Table, ID} RecordID, or the {tb, id} shape SurrealDB's JSON
 * uses. Relation fields come back in different shapes depending on the path
 * that read them, and this reads them all. Anything else gives "". Nothing the
 * Collection methods return is changed; call this on a value to compare or
 * pass it on.
 */
export function AsRecordIDString(value: unknown): string {
    if (typeof value === "string") return normalizeRecordIDString(value);
    if (value === null || typeof value !== "object") return "";
    const ref = value as Record<string, unknown>;
    const table = ref.Table ?? ref.tb;
    const id = ref.ID ?? ref.id;
    if (typeof table !== "string" || table === "") return "";
    if (typeof id !== "string" && typeof id !== "number") return "";
    return table + ":" + unescapeRecordIDPart(String(id));
}

export function emptyRecordID(): RecordID {
    return {
        Table: "",
        ID: "",
    };
}

// Helper function to check if a string contains spaces
function containsSpace(s: string): boolean {
    return s.includes(" ");
}
