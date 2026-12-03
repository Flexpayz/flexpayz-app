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

export {applyJournalUpdates as applyBabyJournalUpdates} from './journalUpdates';
import {applyJournalUpdates as applyBabyJournalUpdates} from './journalUpdates';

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
