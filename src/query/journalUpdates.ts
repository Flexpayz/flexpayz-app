import type {JournalUpdateInput} from '../firestore/schema/journals';

// Journal repositories accept dotted field paths, including nested parent/date entries.
// Copy each traversed object so neither the cache nor a draft snapshot is mutated.
export function applyJournalUpdates<T extends object>(journal: T, updates: JournalUpdateInput): T {
    const result = {...journal};
    for (const [path, value] of Object.entries(updates)) {
        const parts = path.split('.');
        let target = result as unknown as Record<string, unknown>;
        for (const part of parts.slice(0, -1)) {
            target[part] = {...target[part] as Record<string, unknown>};
            target = target[part] as Record<string, unknown>;
        }
        target[parts[parts.length - 1]] = value;
    }
    return result;
}

