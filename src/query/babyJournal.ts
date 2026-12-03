import {queryOptions, useMutation, useQueryClient} from '@tanstack/react-query';
import {getBabyJournal, updateBabyJournal} from '../firestore/repositories/journals';
import type {JournalUpdateInput} from '../firestore/schema/journals';
import type {BabyJournalInformation} from '../components/baby-journal-settings';

export const babyJournalKey = (id: string) => ['managed-baby-journal', id] as const;
export const babyJournalOptions = (id: string) => queryOptions({
    queryKey: babyJournalKey(id),
    queryFn: () => getBabyJournal(id),
    enabled: Boolean(id),
});

// Journal repositories accept dotted field paths, including nested parent/date entries.
// Copy each traversed object so neither the cache nor a draft snapshot is mutated.
export function applyBabyJournalUpdates(journal: BabyJournalInformation, updates: JournalUpdateInput): BabyJournalInformation {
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

export function useUpdateBabyJournal() {
    const client = useQueryClient();
    return useMutation({
        mutationFn: ({id, changes}: {id: string; changes: JournalUpdateInput}) => updateBabyJournal(id, changes),
        onMutate: ({id}) => client.cancelQueries({queryKey: babyJournalKey(id)}),
        onSuccess: async (_result, {id, changes}) => {
            await client.cancelQueries({queryKey: babyJournalKey(id)});
            client.setQueryData<BabyJournalInformation>(babyJournalKey(id), (current) =>
                current ? applyBabyJournalUpdates(current, changes) : current);
        },
    });
}
