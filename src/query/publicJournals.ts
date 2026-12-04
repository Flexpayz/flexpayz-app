import {queryOptions} from '@tanstack/react-query';
import {getAdultJournal, getBabyJournal} from '../firestore/repositories/journals';

// Public journal data belongs to the product-scoped public provider, never the editor cache.
export const publicBabyJournalOptions = (id: string) => queryOptions({
    queryKey: ['public-baby-journal', id],
    queryFn: () => getBabyJournal(id),
    enabled: Boolean(id),
});

export const publicAdultJournalOptions = (id: string) => queryOptions({
    queryKey: ['public-adult-journal', id],
    queryFn: () => getAdultJournal(id),
    enabled: Boolean(id),
});
