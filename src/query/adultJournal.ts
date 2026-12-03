import {queryOptions, useMutation, useQueryClient} from '@tanstack/react-query';
import {getAdultJournal, updateAdultJournal} from '../firestore/repositories/journals';
import type {JournalUpdateInput} from '../firestore/schema/journals';
import type {AdultJournalInformation} from '../components/adult-journal-settings';

export const adultJournalKey = (id: string) => ['managed-adult-journal', id] as const;
export const adultJournalOptions = (id: string) => queryOptions({
    queryKey: adultJournalKey(id),
    queryFn: () => getAdultJournal(id),
    enabled: Boolean(id),
});

export {applyJournalUpdates as applyAdultJournalUpdates} from './journalUpdates';
import {applyJournalUpdates as applyAdultJournalUpdates} from './journalUpdates';

export function useUpdateAdultJournal() {
    const client = useQueryClient();
    return useMutation({
        mutationFn: ({id, changes}: {id: string; changes: JournalUpdateInput}) => updateAdultJournal(id, changes),
        onMutate: ({id}) => client.cancelQueries({queryKey: adultJournalKey(id)}),
        onSuccess: async (_result, {id, changes}) => {
            await client.cancelQueries({queryKey: adultJournalKey(id)});
            client.setQueryData<AdultJournalInformation>(adultJournalKey(id), (current) =>
                current ? applyAdultJournalUpdates(current, changes) : current);
        },
    });
}
