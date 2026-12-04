import {queryOptions, useMutation, useQueryClient} from '@tanstack/react-query';
import {getAnimalTag, updateAnimalTag} from '../firestore/repositories/animalTags';
import type {AnimalTagConfig} from '../firestore/schema/animalTag';

export const animalTagKey = (id: string) => ['managed-animal-tag', id] as const;
export const animalTagOptions = (id: string) => queryOptions({
    queryKey: animalTagKey(id), queryFn: () => getAnimalTag(id), enabled: Boolean(id),
});
export const publicAnimalTagOptions = (id: string) => queryOptions({
    queryKey: ['public-animal-tag', id], queryFn: () => getAnimalTag(id), enabled: Boolean(id),
});
export function useUpdateAnimalTag() {
    const client = useQueryClient();
    return useMutation({
        mutationFn: ({id, data}: {id: string; data: AnimalTagConfig}) => updateAnimalTag(id, data),
        onMutate: ({id}) => client.cancelQueries({queryKey: animalTagKey(id)}),
        onSuccess: async (_result, {id, data}) => {
            await client.cancelQueries({queryKey: animalTagKey(id)});
            client.setQueryData(animalTagKey(id), data);
        },
    });
}

// Contact fields merge independently; photo arrays remain one editable value.
export function mergeAnimalTagDraft<T extends object>(remote: T, draft: T, baseline: T): T {
    const result = {...remote};
    for (const key of Object.keys(draft) as (keyof T)[]) {
        const value = draft[key];
        if (value && typeof value === 'object' && !Array.isArray(value)) {
            result[key] = mergeAnimalTagDraft(remote[key] as object, value as object, baseline[key] as object) as T[keyof T];
        } else if (JSON.stringify(value) !== JSON.stringify(baseline[key])) result[key] = value;
    }
    return result;
}
